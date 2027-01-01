const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { lexiconFilterEntries, masteredEntries, tagMasteryRows, UNTAGGED } = require('../ui/lib/helpers.js');
const messages = require('../ui/lib/messages.js');
const sample = require('./fixtures/tag-review.json');

const empty = { active: 0, due: 0, mastered: 0, archived: 0, reviews: 0, correct: 0 };
const snapshot = {
  total: 9, archived: 1, due: 4, mastered: 1, learning: 3,
  tags: sample.tags, untagged: sample.untagged,
};
const snapshotWithTags = tags => ({ ...snapshot, tags });
const entries = () => sample.entries.map(e => ({
  last_seen: 1, encounters: 1, sightings: [], due: 0, stage: 0, tags: [], ...structuredClone(e),
}));
const app = (handlers = {}, ui_lang) => start('index', { ui_lang }, {
  lexicon_list: entries, vocabulary_stats: () => structuredClone(snapshot),
  history_list: () => ({ revision: 0, entries: [] }), ...handlers,
});
const buttons = id => id('stats-mastery-list').querySelectorAll('.tag-mastery-row');
const names = id => buttons(id).map(row => row.firstElementChild.textContent);
const button = (id, name) => buttons(id).find(row => row.firstElementChild.textContent === name);
const metrics = (id, name) => button(id, name).children.slice(1).map(cell => cell.lastElementChild.textContent);
const words = id => id('lex-list').children.map(item => item.dataset.word);
const masteryRow = (id, name) => id('stats-mastery-list').children.find(li => li.querySelector('.tag-mastery-row') === button(id, name));
const masteryReview = (id, name) => masteryRow(id, name).querySelector('.tag-mastery-review');
const reviewGrade = (document, name) => document.querySelectorAll('.rv-grade').find(b => b.dataset.grade === name);

function tagPlan(words) {
  return {
    as_of: sample.as_of, next_due: null, ready_count: words.length,
    items: words.map((word, i) => ({ word, due: sample.as_of - i, interval_days: 1 })),
    round: {
      progress: { today_reviewed: 0, daily_goal: 15, current_streak: 1, due_count: 0 },
      cards: words.map(word => ({
        word, gloss: 'meaning', definition: '', encounters: 1, added: 1, sightings: [],
        preview: { again: 1, hard: 2, good: 3, easy: 4 },
      })).slice(0, 30),
    },
  };
}

test('native tag fixture agrees with the Wordbook, mastery and due filters and saved ratings', () => {
  const data = entries();
  const rows = tagMasteryRows(snapshot);
  assert.equal(rows.length, 8);
  for (const row of rows) {
    const options = { tag: row.tag, now: sample.as_of };
    const matching = lexiconFilterEntries(data, options);
    const due = lexiconFilterEntries(data, { ...options, filter: 'due' });
    const archived = matching.filter(e => e.archived);
    const saved = matching.reduce((n, e) => n + (e.reviews || 0), 0);
    const missed = matching.reduce((n, e) => n + (e.lapses || 0), 0);
    const counts = row.tag === UNTAGGED ? sample.untagged : sample.tags[row.tag];
    assert.equal(row.total, matching.length, row.tag);
    assert.equal(row.due, due.length, row.tag);
    assert.equal(row.mastered, masteredEntries(matching).length, row.tag);
    assert.equal(counts.archived, archived.length, row.tag);
    assert.equal(counts.reviews, saved, row.tag);
    assert.equal(counts.correct, saved - missed, row.tag);
    assert.equal(row.accuracy, saved ? (saved - missed) / saved : null, row.tag);
  }
  assert.deepEqual(lexiconFilterEntries(data, { tag: UNTAGGED }).map(e => e.word), ['plain', 'untagged']);
  assert.deepEqual(lexiconFilterEntries(data, { tag: 'water' }).map(e => e.word), ['river', 'tide', 'lake', 'sea']);
});

for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((locale || 'default English') + ' · counts, weighted accuracy, no ratings and zero correct', async () => {
    const { id, locale: language } = await app({}, locale);
    await id('lex-stats-open').click();
    assert.equal(language(), locale || 'en');
    assert.equal(id('stats-mastery').hidden, false);
    assert.equal(id('stats-mastery-title').textContent, messages.tagMastery[i]);
    assert.deepEqual(metrics(id, '#water'), ['4', '1', '1 (25%)', '80%']);
    assert.deepEqual(metrics(id, '#travel'), ['3', '2', '0 (0%)', '50%']);
    assert.deepEqual(metrics(id, '#old'), ['1', '0', '0 (0%)', '100%']);
    assert.deepEqual(metrics(id, '#mixed'), ['2', '0', '1 (50%)', '100%']);
    assert.deepEqual(metrics(id, messages.untagged[i]), ['2', '2', '0 (0%)', '0%']);
    assert.deepEqual(metrics(id, '#later'), ['1', '0', '0 (0%)', messages.tagNoReviews[i]]);
    for (const key of ['statsTotal', 'tagMasteryDue', 'mastered', 'tagAccuracy']) {
      assert.ok(button(id, '#later').textContent.includes(messages[key][i]), key);
    }
  });

  test((locale || 'default English') + ' · a row opens the exact group from history and clears conflicting filters', async () => {
    const { id, document, keydown } = await app({}, locale);
    await id('btn-book').click();
    const pills = document.querySelectorAll('#lex-filters .fpill');
    pills.find(pill => pill.dataset.filter === 'starred').click();
    id('lex-due-tomorrow').click();
    id('lex-group').click();
    id('lex-search').value = 'absent';
    id('lex-search').oninput();
    await id('tab-history').click();
    await id('lex-stats-open').click();
    await button(id, '#travel').lastElementChild.click();
    assert.equal(id('view-lexicon').hidden, false);
    assert.equal(id('tab-words').getAttribute('aria-selected'), 'true');
    assert.equal(id('lex-search').value, '');
    assert.equal(pills[0].getAttribute('aria-pressed'), 'true');
    assert.equal(id('lex-due-all').getAttribute('aria-pressed'), 'true');
    assert.equal(id('lex-tag').value, 'travel');
    assert.equal(document.activeElement, id('lex-tag'));
    assert.deepEqual(words(id), ['river', 'train', 'port']);
    await id('lex-stats-open').click();
    button(id, messages.untagged[i]).focus();
    keydown('Enter');
    await flush();
    assert.equal(id('lex-tag').value, UNTAGGED);
    assert.deepEqual(words(id), ['plain', 'untagged']);
    assert.equal(id('lex-tag').children.find(o => o.value === UNTAGGED).textContent, messages.untagged[i]);
    id('lex-tag').value = '';
    id('lex-tag').onchange();
    assert.equal(words(id).length, 9);
  });

  test((locale || 'default English') + ' · mastery action opens the tagged SRS queue and returns with refreshed counts', async () => {
    const tags = structuredClone(sample.tags);
    let statsReads = 0;
    const { id, document } = await app({
      vocabulary_stats: () => { statsReads++; return snapshotWithTags(tags); },
      echo_tag: ({ tag }) => tagPlan(tags[tag]?.due ? sample.cards[tag] : []),
      echo_review_grade: () => {
        tags.water.due = 0;
        tags.water.reviews++;
        tags.water.correct++;
        return { today_reviewed: 1, daily_goal: 15, current_streak: 1, due_count: 0 };
      },
    }, locale);
    await id('lex-stats-open').click();
    const action = masteryReview(id, '#water');
    assert.equal(action.textContent, messages.tagMasteryReview[i]);
    assert.equal(action.disabled, false);
    await action.click();
    assert.equal(id('rv-tag').textContent, '#water');
    assert.equal(id('rv-progress').textContent, '1 / 1');
    await id('rv-show').click();
    const saved = reviewGrade(document, 'good').click();
    await saved;
    await flush();
    assert.equal(id('view-stats').hidden, false);
    assert.equal(statsReads, 2);
    assert.equal(masteryReview(id, '#water').disabled, true);
    assert.equal(masteryRow(id, '#water').lastElementChild.textContent, messages.tagReviewNoneDue[i]);
  });

  test((locale || 'default English') + ' · mastery rows show the localized no-due prompt and reject an old due snapshot', async () => {
    let calls = 0;
    const { id } = await app({
      vocabulary_stats: () => snapshotWithTags(structuredClone(sample.tags)),
      echo_tag: () => { calls++; return tagPlan([]); },
    }, locale);
    await id('lex-stats-open').click();
    const noDue = masteryReview(id, '#done');
    assert.equal(noDue.textContent, messages.tagMasteryReview[i]);
    assert.equal(noDue.disabled, true);
    assert.equal(masteryRow(id, '#done').lastElementChild.textContent, messages.tagReviewNoneDue[i]);
    await masteryReview(id, '#water').click();
    assert.equal(calls, 1);
    assert.equal(id('queue-empty').hidden, false);
    assert.equal(id('queue-empty').textContent, messages.tagReviewNoneDue[i]);
  });

  test((locale || 'default English') + ' · untagged mastery review names the localized group', async () => {
    let selected;
    const { id } = await app({
      echo_tag: ({ tag }) => { selected = tag; return tagPlan(['plain']); },
    }, locale);
    await id('lex-stats-open').click();
    await masteryReview(id, messages.untagged[i]).click();
    assert.equal(selected, ' ');
    assert.equal(id('rv-tag').textContent, messages.untagged[i]);
  });
}

// Like a tag round, a weak round is capped natively. There is no Today list.
function weakPlan(words) {
  const { as_of, ready_count, round } = tagPlan(words);
  return { as_of, ready_count, round };
}

for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((locale || 'default English') + ' · weak words use saved SRS ratings and refresh all affected tags', async () => {
    let reads = 0;
    const ratings = [];
    const { id, document } = await app({
      vocabulary_stats: () => {
        reads++;
        const n = ratings.length;
        const shared = { ...empty, active: 1 - n, due: 1 - n, mastered: n, reviews: n, correct: n };
        return { ...snapshot, total: 1, due: 1 - n, mastered: n, tags: { water: shared, travel: shared }, untagged: empty };
      },
      echo_weak: () => weakPlan(ratings.length ? [] : ['river']),
      echo_review_grade: ({ word, grade }) => {
        ratings.push([word, grade]);
        return { today_reviewed: 1, daily_goal: 15, current_streak: 1, due_count: 0 };
      },
    }, locale);
    await id('lex-stats-open').click();
    const action = id('stats-weak-review');
    assert.equal(action.textContent, messages.weakReviewStart[i]);
    assert.equal(action.disabled, false);
    assert.equal(id('stats-weak-hint').textContent, messages.weakReviewHint[i]);
    assert.equal(id('stats-weak-hint').hidden, false);
    assert.equal(id('stats-weak-empty').hidden, true);
    await action.click();
    assert.equal(id('rv-title').textContent, messages.weakReviewTitle[i]);
    assert.equal(id('view-review').getAttribute('aria-label'), messages.weakReviewTitle[i]);
    assert.equal(id('rv-progress').textContent, messages.weakReviewProgress[i].replace('{current}', 1).replace('{total}', 1));
    for (const name of ['rv-tag', 'rv-export-tag', 'rv-queue', 'rv-today']) assert.equal(id(name).hidden, true);
    await id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'river');
    await reviewGrade(document, 'easy').click();
    await flush();
    assert.deepEqual(ratings, [['river', 'easy']]);
    assert.equal(reads, 2);
    assert.equal(id('view-stats').hidden, false);
    assert.equal(id('stats-mastered').textContent, '1');
    for (const tag of ['#water', '#travel']) assert.deepEqual(metrics(id, tag), ['1', '0', '1 (100%)', '100%']);
    assert.equal(action.disabled, true);
    assert.equal(id('stats-weak-hint').hidden, true);
    assert.equal(id('stats-weak-empty').hidden, false);
    assert.equal(id('stats-weak-empty').textContent, messages.weakReviewNoneDue[i]);
  });

  test((locale || 'default English') + ' · a stale positive count cannot start an empty weak round or a general round', async () => {
    let reads = 0;
    const { id, keydown } = await app({
      echo_weak: () => { reads++; return weakPlan([]); },
    }, locale);
    await id('lex-stats-open').click();
    await id('stats-weak-review').click();
    assert.equal(reads, 1);
    assert.equal(id('rv-card').hidden, true);
    assert.equal(id('rv-done').hidden, false);
    assert.equal(id('rv-done').children[1].textContent, messages.weakReviewNoneDue[i]);
    assert.equal(id('rv-more').hidden, true);
    keydown('Escape');
    await flush();
    assert.equal(id('view-stats').hidden, false);
  });
}

for (const [state, lang] of [['card', 1], ['empty', 2], ['continue', 2], ['error', 1]]) {
  test('a delayed language preference updates the visible weak review ' + state + ' in place', async () => {
    let configure, reads = 0, ratings = 0;
    const { id, document, locale } = await app({
      get_config: () => new Promise(resolve => { configure = resolve; }),
      echo_weak: () => {
        reads++;
        if (state === 'error') throw Error('offline');
        return weakPlan(state === 'empty' ? [] : [reads === 1 ? 'first' : 'next']);
      },
      echo_review_grade: () => ({ today_reviewed: ++ratings, daily_goal: 15, current_streak: 1, due_count: 1 }),
    });
    await id('lex-stats-open').click();
    await id('stats-weak-review').click();
    assert.equal(locale(), 'en');
    if (state === 'continue') {
      await id('rv-show').click();
      await reviewGrade(document, 'good').click();
      await flush();
    }
    const active = document.activeElement;
    const ui_lang = lang === 1 ? 'zh-CN' : 'zh-TW';
    configure({ ui_lang });
    await flush();
    assert.equal(locale(), ui_lang);
    assert.equal(id('rv-title').textContent, messages.weakReviewTitle[lang]);
    assert.equal(id('view-review').getAttribute('aria-label'), messages.weakReviewTitle[lang]);
    if (state === 'card') {
      assert.equal(id('rv-progress').textContent, messages.weakReviewProgress[lang].replace('{current}', 1).replace('{total}', 1));
    } else if (state === 'empty') {
      assert.equal(id('rv-done').children[1].textContent, messages.weakReviewNoneDue[lang]);
    } else if (state === 'continue') {
      assert.equal(id('rv-more').textContent, messages.reviewMore[lang].replace('{count}', 1));
    } else {
      assert.equal(id('rv-status').textContent, messages.reviewLoadFailed[lang]);
      assert.equal(id('rv-reload').hidden, false);
    }
    assert.equal(document.activeElement, active);
    assert.equal(ratings, state === 'continue' ? 1 : 0);
    assert.equal(reads, 1 + ratings);
  });
}

test('weak review rereads after each batch and on Continue, independently of global counts', async () => {
  const pending = Array.from({ length: 31 }, (_, i) => 'weak-' + i);
  const saved = [];
  let queueReads = 0, statsReads = 0;
  const { id, document } = await app({
    vocabulary_stats: () => { statsReads++; return { ...snapshot, total: 31, due: pending.length }; },
    echo_weak: () => { queueReads++; return weakPlan(pending); },
    echo_review_grade: ({ word }) => {
      saved.push(word);
      pending.shift();
      return { today_reviewed: saved.length, daily_goal: 15, current_streak: 1, due_count: pending.length ? 0 : 55 };
    },
  });
  await id('lex-stats-open').click();
  await id('stats-weak-review').click();
  const first = pending.slice(0, 30);
  for (const word of first) {
    await id('rv-show').click();
    assert.equal(id('rv-word').textContent, word);
    await reviewGrade(document, 'again').click();
  }
  await flush();
  assert.deepEqual(saved, first);
  assert.equal(statsReads, 1);
  assert.equal(id('rv-more').hidden, false);
  assert.equal(id('rv-more').textContent, messages.reviewMore[0].replace('{count}', 1));
  assert.equal(id('rv-practice').hidden, true);
  assert.match(id('rv-progress').textContent, /30 \/ 30/);
  pending[0] = 'replacement';
  await id('rv-more').click();
  assert.match(id('rv-progress').textContent, /1 \/ 1/);
  assert.equal(id('rv-title').textContent, messages.weakReviewTitle[0]);
  await id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'replacement');
  await reviewGrade(document, 'hard').click();
  await flush();
  assert.equal(queueReads, 4);
  assert.equal(statsReads, 2);
  assert.equal(id('view-stats').hidden, false);
});

for (const action of ['rv-more', 'rv-reload']) {
  test('weak review returns to fresh Stats when no words remain on ' + action, async () => {
    let reads = 0, statsReads = 0;
    const { id, document } = await app({
      vocabulary_stats: () => ({ ...snapshot, due: ++statsReads === 1 ? 2 : 0 }),
      echo_weak: () => {
        if (++reads === 1) return weakPlan(['first']);
        if (reads === 2 && action === 'rv-reload') throw Error('offline');
        return weakPlan(reads === 2 ? ['removed'] : []);
      },
      echo_review_grade: () => ({ today_reviewed: 1, daily_goal: 15, current_streak: 1, due_count: 1 }),
    });
    await id('lex-stats-open').click();
    await id('stats-weak-review').click();
    await id('rv-show').click();
    await reviewGrade(document, 'good').click();
    await flush();
    assert.equal(id(action).hidden, false);
    await id(action).click();
    assert.equal(reads, 3);
    assert.equal(statsReads, 2);
    assert.equal(id('view-stats').hidden, false);
    assert.equal(id('stats-weak-empty').hidden, false);
    assert.equal(id('stats-weak-review').disabled, true);
  });
}

test('Escape during a weak rating waits for the save and refreshes Stats exactly once', async () => {
  let finish, writes = 0, reads = 0;
  const { id, document, keydown } = await app({
    vocabulary_stats: () => ({ ...snapshot, due: ++reads === 1 ? 2 : 1 }),
    echo_weak: () => weakPlan(['first', 'second']),
    echo_review_grade: () => { writes++; return new Promise(resolve => { finish = resolve; }); },
  });
  await id('lex-stats-open').click();
  await id('stats-weak-review').click();
  await id('rv-show').click();
  const save = reviewGrade(document, 'hard').click();
  keydown('Escape');
  keydown('Escape', { repeat: true });
  assert.equal(reads, 1);
  assert.equal(id('view-review').hidden, false);
  finish({ today_reviewed: 1, daily_goal: 15, current_streak: 1, due_count: 1 });
  await save;
  assert.equal(writes, 1);
  assert.equal(reads, 2);
  assert.equal(id('view-stats').hidden, false);
  assert.equal(id('stats-due').textContent, '1');
});

for (const phase of ['load', 'grade']) {
  test('a late weak ' + phase + ' cannot change a replacement Echo round', async () => {
    let finish;
    const pending = () => new Promise(resolve => { finish = resolve; });
    const { id, document, emit, keydown } = await app({
      echo_weak: phase === 'load' ? pending : () => weakPlan(['old']),
      echo_review_grade: pending,
      echo_round: () => weakPlan(['ordinary']).round,
    });
    await id('lex-stats-open').click();
    let late = id('stats-weak-review').click();
    if (phase === 'load') {
      keydown('Escape');
      await flush();
      assert.equal(id('view-stats').hidden, false);
    } else {
      await late;
      await id('rv-show').click();
      late = reviewGrade(document, 'good').click();
    }
    await emit('open-review');
    finish(phase === 'load' ? weakPlan(['old']) : { today_reviewed: 1, daily_goal: 15, current_streak: 1, due_count: 0 });
    await late;
    assert.equal(id('view-review').hidden, false);
    assert.equal(id('rv-title').textContent, messages.echo[0]);
    assert.equal(id('rv-progress').textContent, '1 / 1');
    assert.equal(document.activeElement, id('rv-show'));
    await id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'ordinary');
  });
}

test('weak reload stays scoped after a failed read, a stale grade and a failed end-of-batch read', async () => {
  let reads = 0, saves = 0;
  const { id, document } = await app({
    echo_weak: () => {
      reads++;
      if (reads === 1 || reads === 4) throw Error('offline');
      return weakPlan([reads === 2 ? 'old' : 'fresh']);
    },
    echo_review_grade: () => {
      if (++saves === 1) throw 'reviewChanged';
      return { today_reviewed: 1, daily_goal: 15, current_streak: 1, due_count: 0 };
    },
  });
  await id('lex-stats-open').click();
  await id('stats-weak-review').click();
  assert.equal(id('rv-reload').hidden, false);
  await id('rv-reload').click();
  await id('rv-show').click();
  await reviewGrade(document, 'good').click();
  assert.equal(id('rv-status').textContent, messages.reviewChanged[0]);
  await reviewGrade(document, 'good').click();
  assert.equal(saves, 1);
  await id('rv-reload').click();
  await id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'fresh');
  await reviewGrade(document, 'good').click();
  await flush();
  assert.equal(id('view-review').hidden, false);
  assert.equal(id('rv-more').hidden, true);
  assert.equal(id('rv-reload').hidden, false);
  await id('rv-reload').click();
  assert.equal(reads, 5);
  assert.equal(id('rv-title').textContent, messages.weakReviewTitle[0]);
});

for (const failGoal of [false, true]) {
  test('weak batch retry survives a ' + (failGoal ? 'failed' : 'saved') + ' daily goal change', async () => {
    let reads = 0, goals = 0, ratings = 0;
    const { id, document } = await app({
      echo_weak: () => {
        if (++reads === 2) throw Error('offline');
        return weakPlan(reads === 1 ? ['first'] : []);
      },
      echo_review_grade: () => ({ today_reviewed: ++ratings, daily_goal: 15, current_streak: 1, due_count: 0 }),
      echo_set_goal: ({ goal }) => {
        goals++;
        if (failGoal) throw Error('offline');
        return { today_reviewed: 1, daily_goal: goal, current_streak: 1, due_count: 5 };
      },
    });
    await id('lex-stats-open').click();
    await id('stats-weak-review').click();
    await id('rv-show').click();
    await reviewGrade(document, 'good').click();
    await flush();
    assert.equal(id('rv-reload').hidden, false);
    await id('rv-stats').click();
    assert.equal(goals, 1);
    assert.equal(id('rv-reload').hidden, false);
    assert.equal(id('rv-status').textContent, messages.reviewLoadFailed[0]);
    assert.equal(id('rv-more').hidden, true);
    if (failGoal) assert.equal(id('rv-goal-error').textContent, messages.reviewGoalFailed[0]);
    await id('rv-reload').click();
    assert.equal(id('view-stats').hidden, false);
    assert.equal(reads, 3);
    assert.equal(ratings, 1);
  });
}

test('a late weak batch check cannot close a replacement review', async () => {
  let finish, reads = 0;
  const { id, document } = await app({
    echo_weak: () => ++reads === 2 ? new Promise(resolve => { finish = resolve; }) : weakPlan(['word' + reads]),
    echo_review_grade: () => ({ today_reviewed: 1, daily_goal: 15, current_streak: 1, due_count: 0 }),
  });
  await id('lex-stats-open').click();
  await id('stats-weak-review').click();
  await id('rv-show').click();
  await reviewGrade(document, 'good').click();
  await id('rv-quit').click();
  await id('stats-weak-review').click();
  finish(weakPlan([]));
  await flush();
  await id('rv-show').click();
  assert.equal(id('view-review').hidden, false);
  assert.equal(id('rv-word').textContent, 'word3');
});

test('mastery review continues through later SRS batches before returning to Stats', async () => {
  const words = Array.from({ length: 31 }, (_, i) => 'weak-' + i);
  let rated = 0, queueReads = 0;
  const { id, document } = await app({
    vocabulary_stats: () => ({ ...snapshot, tags: { weak: { ...empty, active: 31, due: 31 } } }),
    echo_tag: () => { queueReads++; return tagPlan(words.slice(rated)); },
    echo_review_grade: () => { rated++; return { today_reviewed: rated, daily_goal: 15, current_streak: 1, due_count: 0 }; },
  });
  await id('lex-stats-open').click();
  await masteryReview(id, '#weak').click();
  for (let n = 0; n < 30; n++) {
    await id('rv-show').click();
    await reviewGrade(document, 'good').click();
  }
  await flush();
  assert.equal(id('view-review').hidden, false);
  assert.equal(id('rv-more').hidden, false);
  assert.equal(id('rv-progress').textContent, '30 / 30');
  await id('rv-more').click();
  assert.equal(id('rv-progress').textContent, '1 / 1');
  await id('rv-show').click();
  await reviewGrade(document, 'good').click();
  await flush();
  assert.equal(id('view-stats').hidden, false);
  assert.equal(rated, 31);
  assert.ok(queueReads >= 3);
});

const copySnapshot = {
  total: 6, due: 2, mastered: 2, learning: 1, archived: 1,
  tags: {
    alpha: { ...empty, active: 1, mastered: 1, archived: 1, reviews: 3, correct: 2 },
    beta: { ...empty, active: 2, due: 2 },
  },
  untagged: { ...empty, mastered: 1, reviews: 1 },
};
const tableHeaders = [
  '| Tag | Total words | Due today | Mastered | Mastery rate | Review accuracy |',
  '| 标签 | 总词数 | 今日到期 | 已掌握 | 掌握率 | 复习正确率 |',
  '| 標籤 | 總詞數 | 今日到期 | 已掌握 | 掌握率 | 複習正確率 |',
];

for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((locale || 'default English') + ' · copies only the six mastery columns in the displayed order', async () => {
    let reads = 0;
    const writes = [];
    const { id } = await app({
      vocabulary_stats: () => { reads++; return copySnapshot; },
      copy: ({ text }) => writes.push(text),
    }, locale);
    await id('lex-stats-open').click();
    const copy = id('stats-mastery-copy'), status = id('stats-mastery-copy-status');
    assert.equal(copy.textContent, messages.tagMasteryCopy[i]);
    assert.equal(copy.getAttribute('aria-describedby'), 'stats-mastery-copy-status');
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(id('stats-mastery-empty').hidden, true);
    assert.equal(id('stats-copy-markdown').disabled, true); // No 30-day report required.
    const alpha = '| #alpha | 3 | 0 | 1 | 33% | 67% |';
    const beta = '| #beta | 2 | 2 | 0 | 0% | ' + messages.tagNoReviews[i] + ' |';
    const plain = '| ' + messages.untagged[i] + ' | 1 | 0 | 1 | 100% | 0% |';
    for (const [sort, rows] of [['total', [alpha, beta, plain]], ['due', [beta, alpha, plain]],
      ['mastery', [plain, alpha, beta]]]) {
      const select = id('stats-mastery-sort');
      select.value = sort;
      select.onchange();
      assert.equal(status.textContent, '');
      assert.deepEqual(names(id), rows.map(row => row.split(' | ')[0].slice(2)));
      await copy.click();
      assert.equal(writes.pop(), [tableHeaders[i], '| --- | --- | --- | --- | --- | --- |', ...rows, ''].join('\n'));
      assert.equal(writes.length, 0);
      assert.equal(status.textContent, messages.tagMasteryCopied[i]);
      assert.equal(id('stats-export-message').textContent, messages.statsExportIncomplete[i]);
    }
    assert.equal(reads, 1);
  });

  test((locale || 'default English') + ' · failed copy can retry, then empty and incomplete data retire the table', async () => {
    let data = copySnapshot, writes = 0;
    const { id } = await app({
      vocabulary_stats: () => data,
      copy: () => { if (++writes === 1) throw Error('synthetic'); },
    }, locale);
    await id('lex-stats-open').click();
    const copy = id('stats-mastery-copy'), status = id('stats-mastery-copy-status');
    await copy.click();
    assert.equal(status.textContent, messages.copyFailed[i]);
    assert.ok(status.classList.contains('error'));
    await copy.click();
    assert.equal(status.textContent, messages.tagMasteryCopied[i]);
    assert.ok(!status.classList.contains('error'));
    for (const patch of [{ total: 0 }, { total: -1 }, { tags: {}, untagged: empty }, { tags: undefined },
      { untagged: undefined }, { untagged: { ...empty, reviews: undefined } },
      { untagged: { ...empty, correct: 1 } }, { untagged: { ...empty, due: 1 } }]) {
      data = { ...copySnapshot, ...patch };
      await id('stats-refresh').click();
      assert.equal(id('stats-mastery-empty').hidden, false);
      assert.equal(id('stats-mastery-empty').textContent, messages.tagMasteryEmpty[i]);
      assert.equal(status.textContent, '');
      assert.equal(copy.disabled, true);
      await copy.onclick();
    }
    assert.equal(writes, 2);
  });
}

test('Markdown keeps tag punctuation, HTML and line breaks in one literal cell', async () => {
  const tag = 'a|b\\c\n[x](y)\u2028<i>&*z*';
  let output;
  const { id } = await app({
    vocabulary_stats: () => ({ ...copySnapshot, tags: { [tag]: copySnapshot.tags.alpha }, untagged: empty }),
    copy: ({ text }) => { output = text; },
  });
  await id('lex-stats-open').click();
  await id('stats-mastery-copy').click();
  assert.equal(output.split('\n').length, 4);
  assert.equal(output.split('\n')[2], '| #a\\|b\\\\c \\[x\\]\\(y\\) &lt;i&gt;&amp;\\*z\\* | 3 | 0 | 1 | 33% | 67% |');
  assert.deepEqual(names(id), ['#' + tag]);
});

test('pending mastery copies cannot double-write or publish stale results after sorting, refresh or navigation', async () => {
  const pending = [];
  const { id } = await app({
    vocabulary_stats: () => copySnapshot,
    copy: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  });
  await id('lex-stats-open').click();
  const copy = id('stats-mastery-copy'), status = id('stats-mastery-copy-status');
  const first = copy.click();
  assert.ok(copy.disabled);
  assert.equal(status.textContent, messages.tagMasteryCopying[0]);
  await copy.onclick();
  assert.equal(pending.length, 1);
  id('stats-mastery-sort').value = 'due';
  id('stats-mastery-sort').onchange();
  pending[0].resolve();
  await first;
  assert.equal(status.textContent, '');
  assert.equal(copy.disabled, false);
  const old = copy.click();
  await id('stats-refresh').click();
  const current = copy.click();
  pending[1].reject(Error('synthetic'));
  await old;
  assert.ok(copy.disabled);
  assert.equal(status.textContent, messages.tagMasteryCopying[0]);
  await id('stats-back').click();
  await copy.onclick();
  await id('lex-stats-open').click();
  pending[2].resolve();
  await current;
  assert.equal(status.textContent, '');
  assert.equal(copy.disabled, false);
  assert.equal(pending.length, 3);
});

test('failed or superseded reads never copy the previous snapshot, even if the late read succeeds', async () => {
  let finish, reads = 0;
  const writes = [];
  const { id } = await app({
    vocabulary_stats: () => {
      if (++reads === 1) return copySnapshot;
      if (reads === 2) return new Promise(resolve => { finish = resolve; });
      if (reads === 3) throw Error('synthetic');
      return { ...copySnapshot, tags: {} };
    },
    copy: ({ text }) => writes.push(text),
  });
  await id('lex-stats-open').click();
  const copy = id('stats-mastery-copy');
  const slow = id('stats-refresh').click();
  assert.ok(copy.disabled);
  await copy.onclick();
  await id('stats-refresh').click();
  assert.equal(id('stats-error').hidden, false);
  assert.equal(id('stats-mastery-empty').hidden, true);
  await copy.onclick();
  await id('stats-refresh').click();
  finish(copySnapshot);
  await slow;
  await copy.click();
  assert.equal(writes.length, 1);
  assert.match(writes[0], /\| No tags \|/);
  assert.doesNotMatch(writes[0], /alpha|beta/);
});

test('a mastery-only snapshot refreshes at UTC rollover before copying and aborts a superseded copy', async () => {
  let now = Date.UTC(2026, 11, 31, 23, 59, 59), reads = 0, finish;
  const writes = [];
  const { id } = await start('index', {}, {
    vocabulary_stats: () => {
      if (++reads === 1) return copySnapshot;
      if (reads === 2) return { ...copySnapshot, tags: {} };
      if (reads === 3) return new Promise(resolve => { finish = resolve; });
      if (reads === 4) return copySnapshot;
      throw Error('synthetic');
    },
    copy: ({ text }) => writes.push(text),
  }, undefined, undefined, { Date: class extends Date { static now() { return now; } } });
  await id('lex-stats-open').click();
  const copy = id('stats-mastery-copy');
  now += 1000;
  await copy.click();
  assert.equal(reads, 2);
  assert.match(writes[0], /\| No tags \|/);
  assert.doesNotMatch(writes[0], /alpha|beta/);
  now += 86_400_000;
  const slow = copy.click();
  await id('stats-refresh').click();
  finish(copySnapshot);
  await slow;
  now += 86_400_000;
  await copy.click();
  assert.equal(reads, 5);
  assert.equal(writes.length, 1);
  assert.ok(copy.disabled);
  assert.equal(id('stats-error').hidden, false);
});

for (const editing of [false, true]) {
  test('a clipboard reply after midnight refreshes once without replaying the copy' +
    (editing ? ' or closing the goal editor' : ''), async () => {
    let now = Date.UTC(2027, 0, 1, 23, 59, 59), finish, reads = 0;
    const writes = [];
    const { id } = await start('index', {}, {
      vocabulary_stats: () => {
        const date = offset => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);
        const history = Array.from({ length: 30 }, (_, i) => ({ date: date(i - 29), reviewed: 0 }));
        return {
          ...copySnapshot, tags: ++reads === 1 ? copySnapshot.tags : {},
          daily_goal: 15, current_streak: 0, best_streak: 0,
          today: { reviewed: 0 }, last_7: { reviewed: 0 }, last_30: { reviewed: 0 },
          recent_reviews: history.slice(-7), review_heatmap: history,
          forecast: Array.from({ length: 14 }, (_, i) => ({ date: date(i), due: i ? 0 : 2 })),
        };
      },
      copy: ({ text }) => {
        writes.push(text);
        return new Promise(resolve => { finish = resolve; });
      },
    }, undefined, undefined, { Date: class extends Date { static now() { return now; } } });
    await id('lex-stats-open').click();
    const copy = id('stats-mastery-copy');
    const exports = [copy, id('stats-copy-markdown'), id('stats-download-csv'), id('stats-download-ics')];
    assert.ok(exports.every(button => !button.disabled));
    const pending = copy.click();
    assert.ok(exports.every(button => button.disabled));
    if (editing) {
      id('stats-goal-edit').click();
      id('stats-goal-input').value = '27';
    }
    now += 1000;
    finish();
    await pending;
    assert.equal(reads, 2);
    assert.equal(writes.length, 1);
    assert.match(writes[0], /#alpha/);
    assert.deepEqual(names(id), ['No tags']);
    assert.equal(id('stats-mastery-copy-status').textContent, '');
    if (editing) {
      assert.equal(id('stats-goal-editor').hidden, false);
      assert.equal(id('stats-goal-input').value, '27');
      assert.ok(exports.every(button => button.disabled));
      await copy.onclick();
      assert.equal(writes.length, 1);
      id('stats-goal-cancel').click();
    }
    assert.ok(exports.every(button => !button.disabled));
  });
}

test('delayed language preference updates mastery copy status and the next table without a second stats read', async () => {
  let configure, done, reads = 0;
  const writes = [];
  const { id } = await app({
    get_config: () => new Promise(resolve => { configure = resolve; }),
    vocabulary_stats: () => { reads++; return copySnapshot; },
    copy: ({ text }) => {
      writes.push(text);
      if (writes.length === 1) return new Promise(resolve => { done = resolve; });
    },
  });
  await id('lex-stats-open').click();
  const copy = id('stats-mastery-copy'), status = id('stats-mastery-copy-status');
  const pending = copy.click();
  configure({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.tagMasteryCopying[2]);
  done();
  await pending;
  assert.equal(status.textContent, messages.tagMasteryCopied[2]);
  await copy.click();
  assert.deepEqual(writes.map(text => text.split('\n')[0]), [tableHeaders[0], tableHeaders[2]]);
  assert.ok(writes[1].includes(messages.untagged[2]));
  assert.equal(reads, 1);
});

test('sorts descending by total, due or exact mastery rate, persisting across refresh and visits only', async () => {
  let reads = 0;
  const { id } = await app({ vocabulary_stats: () => { reads++; return snapshot; } });
  await id('lex-stats-open').click();
  const select = id('stats-mastery-sort');
  assert.equal(select.value, 'total');
  assert.deepEqual(names(id).slice(0, 4), ['#water', '#travel', '#mixed', 'No tags']);
  select.value = 'due';
  select.onchange();
  assert.deepEqual(names(id).slice(0, 3), ['#travel', 'No tags', '#water']);
  select.value = 'mastery';
  select.onchange();
  assert.equal(reads, 1);
  await id('stats-refresh').click();
  await button(id, '#done').click();
  await id('lex-stats-open').click();
  assert.equal(reads, 3);
  assert.equal(select.value, 'mastery');
  assert.deepEqual(names(id).slice(0, 3), ['#done', '#mixed', '#water']);
  const fresh = await app();
  assert.equal(fresh.id('stats-mastery-sort').value, 'total');
  const tags = { a: { ...empty, active: 501, mastered: 499 }, b: { ...empty, active: 1, mastered: 1 } };
  assert.deepEqual(tagMasteryRows({ tags, untagged: empty }, 'mastery').map(r => r.tag), ['b', 'a']);
});

test('empty, legacy and failed refreshes clear mastery without inventing a no-tag group', async () => {
  const results = [snapshot, { ...snapshot, untagged: undefined }, { ...snapshot, total: 0 },
    { ...snapshot, tags: {} }, { ...snapshot, untagged: empty }];
  const { id } = await app({ vocabulary_stats: () => results.shift() });
  await id('lex-stats-open').click();
  for (let n = 0; n < 2; n++) {
    await id('stats-refresh').click();
    assert.equal(id('stats-mastery').hidden, true);
    assert.deepEqual(names(id), []);
  }
  await id('stats-refresh').click();
  assert.deepEqual(names(id), ['No tags']);
  await id('stats-refresh').click();
  assert.ok(!names(id).includes('No tags'));
  await id('stats-refresh').click();
  assert.equal(id('stats-error').hidden, false);
  assert.deepEqual(names(id), []);
});

test('a newer row wins over both a late list and a failed tag jump', async () => {
  let resolve, reject;
  const results = [new Promise(done => { resolve = done; }), new Promise((_, fail) => { reject = fail; }), entries()];
  const { id } = await app({ lexicon_list: () => results.shift() });
  await id('lex-stats-open').click();
  const old = id('stats-back').click();
  const slow = button(id, '#old').click();
  await button(id, '#water').click();
  resolve([]);
  await old;
  reject(new Error('late'));
  await slow;
  assert.deepEqual(words(id), ['river', 'tide', 'lake', 'sea']);
  assert.equal(id('lex-tag').value, 'water');
  assert.equal(id('stats-mastery-error').hidden, true);
});

test('failed navigation allows retry and a vanished group does not show all words', async () => {
  let reads = 0;
  const { id } = await app({ lexicon_list: () => {
    if (!reads++) throw new Error('offline');
    return entries().filter(e => !e.tags.includes('water'));
  } });
  await id('lex-stats-open').click();
  await button(id, '#water').click();
  assert.equal(id('view-stats').hidden, false);
  assert.equal(id('stats-mastery-error').hidden, false);
  assert.equal(id('stats-mastery-error').textContent, messages.tagOpenError[0]);
  await button(id, '#water').click();
  assert.equal(id('lex-tag').value, 'water');
  assert.deepEqual(words(id), []);
});

for (const [label, tag] of [['#water', 'water'], ['No tags', UNTAGGED]]) {
  test(label + ' remains an empty filter if even the last word disappears before the jump', async () => {
    const { id } = await app({ lexicon_list: () => [] });
    await id('lex-stats-open').click();
    await button(id, label).click();
    id('lex-sort').value = 'alpha';
    id('lex-sort').onchange();
    assert.equal(id('lex-tag').value, tag);
    assert.equal(id('lex-stats').textContent, messages.noMatches[0]);
    assert.equal(id('lex-empty').hidden, true);
    id('lex-tag').value = '';
    id('lex-tag').onchange();
    assert.equal(id('lex-empty').hidden, false);
    assert.equal(id('lex-stats').textContent, '');
  });

  test(label + ' disappearing before a jump stays empty on sort and redraw until the filter changes', async () => {
    const remaining = entries().filter(e => ['port', 'train'].includes(e.word));
    const { id } = await app({ lexicon_list: () => structuredClone(remaining) });
    await id('lex-stats-open').click();
    await button(id, label).click();
    assert.deepEqual(words(id), []);
    const sort = id('lex-sort');
    sort.value = 'alpha';
    sort.onchange();
    assert.deepEqual(words(id), []);
    assert.equal(id('lex-tag').value, tag);
    assert.equal(id('lex-stats').textContent, messages.noMatches[0]);
    assert.equal(id('lex-copy').disabled, true);
    assert.equal(id('lex-select').disabled, true);
    id('lex-group').click();
    id('lex-group').click();
    id('lex-search').oninput();
    await id('lex-stats-open').click();
    await id('stats-back').click();
    assert.equal(id('lex-tag').value, tag);
    assert.deepEqual(words(id), []);
    id('lex-tag').value = '';
    id('lex-tag').onchange();
    assert.equal(words(id).length, remaining.length);
    assert.ok(!id('lex-tag').children.some(option => option.value === tag));
  });
}

const single = { ...empty, active: 1, due: 1 };
const before = { total: 1, due: 1, mastered: 0, learning: 0, archived: 0, tags: { old: single }, untagged: empty };
const word = { ...entries()[0], tags: ['old'], reviews: 0, lapses: 0 };

for (const change of ['star', 'archive', 'batch', 'remove', 'retag']) {
  test('a note saved after a late ' + change + ' confirmation keeps that change without disturbing the new editor', async () => {
    let finish;
    const pending = () => new Promise(resolve => { finish = resolve; });
    const updates = [];
    const { id, emit, document } = await app({
      lexicon_list: () => [{ ...structuredClone(word), starred: false, archived: false }],
      vocabulary_stats: () => before,
      lexicon_toggle_star: pending, lexicon_toggle_archive: pending, lexicon_batch_tag: pending,
      lexicon_update: update => {
        if (change === 'retag' && !finish) return pending().then(() => ({ ...word, ...update }));
        updates.push(structuredClone(update));
        return { ...word, ...update };
      },
    });
    await emit('open-lexicon');
    const list = id('lex-list');
    let writing;
    if (change === 'batch' || change === 'remove') {
      id('lex-select').click();
      id('lex-all').click();
      id('lex-tag-input').value = change === 'remove' ? 'old' : 'batch';
      id('lex-tag-input').oninput();
      writing = id(change === 'remove' ? 'lex-remove-tag' : 'lex-add-tag').click();
    } else if (change === 'retag') {
      list.firstElementChild.click();
      list.querySelector('.e-tags').value = 'new';
      list.querySelector('.e-tags').oninput();
      writing = list.querySelector('.e-save').onclick();
    } else {
      list.firstElementChild.click();
      writing = list.querySelector(change === 'star' ? '.e-star' : '.e-arch').onclick();
    }
    await id('lex-stats-open').click();
    await button(id, '#old').click();
    list.firstElementChild.click();
    const note = list.querySelector('.e-note');
    note.value = 'new note';
    note.oninput();
    const tags = list.querySelector('.e-tags');
    if (change === 'remove') {
      tags.value = 'old, local';
      tags.oninput();
    }
    note.focus();
    if (change === 'batch') finish({ changed: 1, tags: { river: ['old', 'batch'] } });
    else if (change === 'remove') finish({ changed: 1, tags: { river: [] } });
    else finish({ starred: true, archived: true });
    await writing;
    assert.equal(document.activeElement, note);
    assert.equal(list.querySelector('.e-note'), note);
    assert.equal(list.querySelector('.star').textContent, '');
    assert.equal(list.firstElementChild.classList.contains('archived'), false);
    assert.equal(tags.value, change === 'remove' ? 'old, local' : 'old');
    await list.querySelector('.e-save').onclick();
    assert.equal(updates.length, 1);
    assert.equal(updates[0].note, 'new note');
    assert.equal(updates[0].starred, change === 'star');
    assert.equal(updates[0].archived, change === 'archive');
    const expected = { batch: ['old', 'batch'], remove: ['local'], retag: ['new'] };
    assert.deepEqual(updates[0].tags, expected[change] || ['old']);
    if (change === 'remove' || change === 'retag') {
      assert.equal(id('lex-tag').value, 'old');
      assert.equal(id('lex-stats').textContent, messages.noMatches[0]);
    }
  });
}

for (const source of ['fresh list', 'new draft']) {
  test('a late edit carries forward only fields left unchanged by the ' + source, async () => {
    let finish, reads = 0;
    const updates = [];
    const latest = { note: 'current note', tags: ['current'] };
    const { id, emit } = await app({
      lexicon_list: () => [{
        ...structuredClone(word), gloss: 'before', note: '',
        ...(reads++ && source === 'fresh list' ? latest : {}),
      }],
      lexicon_update: update => {
        updates.push(structuredClone(update));
        const saved = { ...word, ...update };
        return updates.length === 1 ? new Promise(resolve => { finish = () => resolve(saved); }) : saved;
      },
    });
    await emit('open-lexicon');
    const list = id('lex-list');
    const edit = (field, value) => {
      const input = list.querySelector('.e-' + field);
      input.value = value;
      input.oninput();
    };
    list.firstElementChild.click();
    edit('gloss', 'confirmed gloss');
    edit('note', 'older note');
    edit('tags', 'older');
    const saving = list.querySelector('.e-save').onclick();
    await id('lex-stats-open').click();
    await id('stats-back').click();
    list.firstElementChild.click();
    if (source === 'new draft') {
      edit('note', latest.note);
      edit('tags', 'current');
    }
    finish();
    await saving;
    assert.equal(list.querySelector('.e-gloss').value, 'before');
    assert.equal(list.querySelector('.e-note').value, latest.note);
    assert.equal(list.querySelector('.e-tags').value, 'current');
    const next = list.querySelector('.e-save').onclick();
    edit('note', 'still typing');
    await next;
    assert.equal(updates[1].gloss, 'confirmed gloss');
    assert.equal(updates[1].note, latest.note);
    assert.deepEqual(updates[1].tags, latest.tags);
    assert.equal(list.querySelector('.e-note').value, 'still typing');
    await list.querySelector('.e-save').onclick();
    assert.equal(updates[2].note, 'still typing');
    assert.equal(updates[2].gloss, 'confirmed gloss');
    assert.deepEqual(updates[2].tags, latest.tags);
  });
}

test('a new toggle supersedes the late flag when saving a note on the replacement card', async () => {
  let finish;
  const sent = [];
  const { id, emit } = await app({
    lexicon_list: () => [{ ...structuredClone(word), starred: false }],
    lexicon_toggle_star: () => finish ? { starred: false } : new Promise(resolve => { finish = resolve; }),
    lexicon_update: update => { sent.push(update.starred); return { ...word, ...update }; },
  });
  await emit('open-lexicon');
  const list = id('lex-list');
  list.firstElementChild.click();
  const old = list.querySelector('.e-star').onclick();
  await id('lex-stats-open').click();
  await id('stats-back').click();
  list.firstElementChild.click();
  finish({ starred: true });
  await old;
  await list.querySelector('.e-star').onclick();
  list.querySelector('.e-note').value = 'current';
  list.querySelector('.e-note').oninput();
  await list.querySelector('.e-save').onclick();
  assert.deepEqual(sent, [false]);
});

for (const route of ['Stats Back', 'tag row']) {
  test(route + ' keeps a save waiting for a star and ignores replies on the reloaded card', async () => {
    let confirm, reply, reads = 0;
    const sent = [];
    const { id, emit, document } = await app({
      lexicon_list: () => [{ ...structuredClone(word), gloss: reads++ ? 'current' : 'original', starred: false, archived: false }],
      vocabulary_stats: () => before,
      lexicon_toggle_star: () => new Promise(resolve => { confirm = resolve; }),
      lexicon_update: update => {
        sent.push(structuredClone(update));
        return new Promise(resolve => { reply = resolve; });
      },
    });
    await emit('open-lexicon');
    const list = id('lex-list');
    list.firstElementChild.click();
    const star = list.querySelector('.e-star').onclick();
    const note = list.querySelector('.e-note');
    note.value = 'captured';
    note.oninput();
    const saving = list.querySelector('.e-save').onclick();
    note.value = 'later typing';
    note.oninput();
    assert.equal(sent.length, 0);
    await id('lex-stats-open').click();
    await (route === 'Stats Back' ? id('stats-back') : button(id, '#old')).click();
    assert.equal(id('view-lexicon').hidden, false);
    id('lex-sort').value = 'alpha';
    id('lex-sort').onchange();
    list.firstElementChild.click();
    const current = list.querySelector('.e-note');
    current.value = 'new draft';
    current.oninput();
    current.focus();
    confirm({ starred: true, archived: true });
    await star;
    await flush();
    assert.equal(sent.length, 1, 'the captured save must reach lexicon_update exactly once');
    assert.deepEqual(sent[0], { word: word.word, gloss: 'original', note: 'captured', tags: ['old'], starred: true, archived: false });
    reply({ ...word, ...sent[0] });
    await saving;
    assert.equal(list.querySelector('.gloss').textContent, 'current');
    assert.equal(list.querySelector('.star').textContent, '');
    assert.equal(list.querySelector('.e-note'), current);
    assert.equal(current.value, 'new draft');
    assert.equal(document.activeElement, current);
    assert.equal(id('lex-tag').value, route === 'Stats Back' ? '' : 'old');
  });
}

test('a star confirmed during a tag jump invalidates the older list even without a save', async () => {
  let confirm, late, reads = 0;
  const { id, emit } = await app({
    lexicon_list: () => ++reads === 2 ? new Promise(resolve => { late = resolve; }) : [{ ...word, starred: reads > 2 }],
    lexicon_toggle_star: () => new Promise(resolve => { confirm = resolve; }),
    vocabulary_stats: () => before,
  });
  await emit('open-lexicon');
  id('lex-list').firstElementChild.click();
  const starring = id('lex-list').querySelector('.e-star').onclick();
  await id('lex-stats-open').click();
  const jump = button(id, '#old').click();
  confirm({ starred: true });
  await starring;
  late([{ ...word, starred: false }]);
  await jump;
  assert.equal(id('lex-list').querySelector('.star').textContent, '★');
  assert.equal(id('lex-tag').value, 'old');
});

test('a batch confirmed after Stats Back still merges into its queued save, never the replacement row', async () => {
  let finish, reads = 0;
  const sent = [];
  const { id, emit } = await app({
    lexicon_list: () => [{ ...word, tags: [reads++ ? 'current' : 'old'] }],
    lexicon_batch_tag: () => new Promise(resolve => { finish = resolve; }),
    lexicon_update: update => { sent.push(structuredClone(update)); return { ...word, ...update }; },
    vocabulary_stats: () => before,
  });
  await emit('open-lexicon');
  id('lex-select').click();
  id('lex-all').click();
  id('lex-tag-input').value = 'batch';
  id('lex-tag-input').oninput();
  const batch = id('lex-add-tag').click();
  id('lex-done').click();
  const list = id('lex-list');
  list.firstElementChild.click();
  list.querySelector('.e-tags').value = 'old, local';
  list.querySelector('.e-tags').oninput();
  const saving = list.querySelector('.e-save').onclick();
  await id('lex-stats-open').click();
  await id('stats-back').click();
  const current = list.firstElementChild;
  finish({ changed: 1, tags: { river: ['old', 'batch'] } });
  await batch;
  await saving;
  assert.deepEqual(sent.map(update => update.tags), [['old', 'local', 'batch']]);
  assert.equal(list.firstElementChild, current);
  assert.equal(current.querySelector('.tagchip').textContent, '#current');
});

test('a list requested after a save started cannot undo that save when it arrives last', async () => {
  let finish, late, reads = 0;
  const { id, emit } = await app({
    lexicon_list: () => reads++ ? new Promise(resolve => { late = resolve; }) : [structuredClone(word)],
    lexicon_update: update => new Promise(resolve => { finish = () => resolve({ ...word, ...update }); }),
  });
  await emit('open-lexicon');
  const list = id('lex-list');
  list.firstElementChild.click();
  list.querySelector('.e-tags').value = 'fresh';
  list.querySelector('.e-tags').oninput();
  const saving = list.querySelector('.e-save').onclick();
  const reload = emit('open-lexicon');
  finish();
  await saving;
  late([structuredClone(word)]);
  await reload;
  assert.equal(list.querySelector('.tagchip').textContent, '#fresh');
});

test('saving the same word again after a jump supersedes the waiting draft and keeps the confirmed flag', async () => {
  let confirm, reads = 0;
  const sent = [];
  const { id, emit } = await app({
    lexicon_list: () => [{ ...word, starred: false, archived: !!reads++ }],
    lexicon_toggle_star: () => new Promise(resolve => { confirm = resolve; }),
    lexicon_update: update => { sent.push(structuredClone(update)); return { ...word, ...update }; },
    vocabulary_stats: () => before,
  });
  await emit('open-lexicon');
  const list = id('lex-list');
  const save = text => {
    const note = list.querySelector('.e-note');
    note.value = text;
    note.oninput();
    return list.querySelector('.e-save').onclick();
  };
  list.firstElementChild.click();
  const starring = list.querySelector('.e-star').onclick();
  const older = save('older');
  await id('lex-stats-open').click();
  await button(id, '#old').click();
  list.firstElementChild.click();
  const newer = save('newer');
  assert.equal(sent.length, 0);
  confirm({ starred: true, archived: false });
  await starring;
  await older;
  await newer;
  assert.deepEqual(sent.map(x => [x.note, x.starred, x.archived]), [['newer', true, true]]);
  assert.equal(list.querySelector('.e-note').value, 'newer');
  assert.equal(list.querySelector('.star').textContent, '★');
});

test('a change during the history part of Stats Back still returns with an up-to-date list', async () => {
  let finish, history, reads = 0, saved = false;
  const { id, emit } = await app({
    lexicon_list: () => [{ ...word, tags: [saved ? 'new' : 'old'] }],
    lexicon_update: () => new Promise(resolve => { finish = resolve; }),
    history_list: () => ++reads === 2 ? new Promise(resolve => { history = resolve; }) : { revision: 0, entries: [] },
    vocabulary_stats: () => saved ? { ...before, tags: { new: single } } : before,
  });
  await emit('open-lexicon');
  const list = id('lex-list');
  list.firstElementChild.click();
  list.querySelector('.e-tags').value = 'new';
  list.querySelector('.e-tags').oninput();
  const saving = list.querySelector('.e-save').onclick();
  await id('tab-history').click();
  await id('lex-stats-open').click();
  const back = id('stats-back').click();
  await flush();
  saved = true;
  finish({ ...word, tags: ['new'] });
  await saving;
  history({ revision: 0, entries: [] });
  await back;
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(id('tab-history').getAttribute('aria-selected'), 'true');
  await id('tab-words').click();
  assert.equal(list.querySelector('.tagchip').textContent, '#new');
});

test('a failed list superseded by an archive still opens the requested tag on a fresh read', async () => {
  let finish, fail, reads = 0;
  const { id, emit } = await app({
    lexicon_list: () => ++reads === 2 ? new Promise((_, reject) => { fail = reject; }) : [{ ...word, archived: reads > 2 }],
    lexicon_toggle_archive: () => new Promise(resolve => { finish = resolve; }),
    vocabulary_stats: () => before,
  });
  await emit('open-lexicon');
  id('lex-list').firstElementChild.click();
  const archiving = id('lex-list').querySelector('.e-arch').onclick();
  await id('lex-stats-open').click();
  const jump = button(id, '#old').click();
  finish({ archived: true });
  await archiving;
  fail(new Error('expired list'));
  await jump;
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(id('lex-tag').value, 'old');
  assert.ok(id('lex-list').firstElementChild.classList.contains('archived'));
});

for (const action of ['save', 'batch', 'archive', 'delete']) {
  test(action + ' settling in Stats supersedes the in-flight snapshot and updates both sections', async () => {
    let finish, late, updated, reads = 0;
    const pending = () => new Promise(resolve => { finish = resolve; });
    const { id, emit } = await app({
      lexicon_list: () => [structuredClone(word)],
      lexicon_update: pending, lexicon_batch_tag: pending, lexicon_toggle_archive: pending, lexicon_delete: pending,
      vocabulary_stats: () => ++reads === 1 ? new Promise(resolve => { late = resolve; }) : updated,
    });
    await emit('open-lexicon');
    const item = id('lex-list').firstElementChild;
    let writing, result;
    if (action === 'batch') {
      id('lex-select').click();
      id('lex-all').click();
      id('lex-tag-input').value = 'new';
      id('lex-tag-input').oninput();
      writing = id('lex-add-tag').click();
      result = { changed: 1, tags: { river: ['old', 'new'] } };
      updated = { ...before, tags: { old: single, new: single } };
    } else if (action === 'delete') {
      writing = item.querySelector('.del').click();
      updated = { ...before, total: 0, due: 0, tags: {} };
    } else {
      item.click();
      if (action === 'archive') {
        writing = item.querySelector('.e-arch').onclick();
        result = { archived: true };
        updated = { ...before, due: 0, archived: 1, tags: { old: { ...empty, archived: 1 } } };
      } else {
        item.querySelector('.e-tags').value = 'new';
        item.querySelector('.e-tags').oninput();
        writing = item.querySelector('.e-save').onclick();
        result = { ...word, tags: ['new'] };
        updated = { ...before, tags: { new: single } };
      }
    }
    const first = id('lex-stats-open').click();
    finish(result);
    await writing;
    await flush();
    assert.equal(reads, 2);
    const expected = Object.keys(updated.tags).sort().map(tag => '#' + tag);
    assert.deepEqual(names(id), expected);
    late(before);
    await first;
    assert.deepEqual(names(id), expected);
    assert.equal(id('stats-total').textContent, String(updated.total));
    assert.equal(id('stats-due').textContent, String(updated.due));
    assert.equal(id('stats-tag-list').children.length, expected.length);
    assert.equal(id('stats-mastery').hidden, !updated.total);
    for (const tag of expected) assert.equal(metrics(id, tag)[1], String(updated.due));
  });
}

test('a write finishing during a tag jump invalidates the old list and reloads the requested tag', async () => {
  let save, reply, reads = 0, saved = false;
  const { id, emit } = await app({
    lexicon_list: () => ++reads === 2 ? new Promise(resolve => { reply = resolve; }) : [{ ...word, archived: saved }],
    lexicon_toggle_archive: () => new Promise(resolve => { save = resolve; }),
    vocabulary_stats: () => saved ? { ...before, due: 0, archived: 1, tags: { old: { ...empty, archived: 1 } } } : before,
  });
  await emit('open-lexicon');
  id('lex-list').firstElementChild.click();
  const writing = id('lex-list').querySelector('.e-arch').onclick();
  await id('lex-stats-open').click();
  const jump = button(id, '#old').click();
  saved = true;
  save({ archived: true });
  await writing;
  reply([word]);
  await jump;
  assert.equal(reads, 3);
  assert.equal(id('lex-tag').value, 'old');
  assert.deepEqual(words(id), ['river']);
  assert.ok(id('lex-list').firstElementChild.classList.contains('archived'));
});

const withGoal = (stats, goal) => ({
  ...stats, daily_goal: goal, current_streak: 0, today: { reviewed: 0 },
  recent_reviews: Array.from({ length: 7 }, (_, i) => ({ date: '2026-01-0' + (i + 1), reviewed: 0 })),
});

test('refreshing tags after a delayed edit preserves an open daily goal draft and its save', async () => {
  let finish, changed = false, goal = 15;
  const { id, emit, document } = await app({
    lexicon_list: () => [structuredClone(word)],
    lexicon_update: () => new Promise(resolve => { finish = resolve; }),
    echo_set_goal: args => { goal = args.goal; },
    vocabulary_stats: () => withGoal({ ...before, tags: changed ? { new: single } : before.tags }, goal),
  });
  await emit('open-lexicon');
  const item = id('lex-list').firstElementChild;
  item.click();
  item.querySelector('.e-tags').value = 'new';
  item.querySelector('.e-tags').oninput();
  const writing = item.querySelector('.e-save').onclick();
  await id('lex-stats-open').click();
  id('stats-goal-edit').click();
  id('stats-goal-input').value = '31';
  changed = true;
  finish({ ...word, tags: ['new'] });
  await writing;
  await flush();
  assert.deepEqual(names(id), ['#new']);
  assert.equal(id('stats-goal-editor').hidden, false);
  assert.equal(document.activeElement, id('stats-goal-input'));
  assert.equal(id('stats-goal-input').value, '31');
  await id('stats-goal-save').click();
  assert.equal(goal, 31);
  assert.equal(id('stats-goal-editor').hidden, true);
  assert.deepEqual(names(id), ['#new']);
});

test('a goal save supersedes the late tag refresh started during that save', async () => {
  let remove, save, late, reads = 0;
  const after = { ...before, tags: {}, total: 0, due: 0 };
  const { id, emit } = await app({
    lexicon_list: () => [structuredClone(word)],
    lexicon_delete: () => new Promise(resolve => { remove = resolve; }),
    echo_set_goal: () => new Promise(resolve => { save = resolve; }),
    vocabulary_stats: () => {
      if (++reads === 2) return new Promise(resolve => { late = resolve; });
      return reads === 1 ? withGoal(before, 15) : withGoal(after, 30);
    },
  });
  await emit('open-lexicon');
  const deleting = id('lex-list').querySelector('.del').click();
  await id('lex-stats-open').click();
  id('stats-goal-edit').click();
  id('stats-goal-input').value = '30';
  const saving = id('stats-goal-save').click();
  remove();
  await deleting;
  assert.equal(id('stats-goal-save').disabled, true);
  save();
  await saving;
  assert.equal(reads, 3);
  late(withGoal(before, 15));
  await flush();
  assert.deepEqual(names(id), []);
  assert.ok(id('stats-goal-progress').textContent.includes('30'));
  assert.equal(id('stats-loading').hidden, true);
});

test('a pending history read cannot reopen history over a newer tag jump', async () => {
  let reads = 0, late;
  const { id, emit } = await app({
    history_list: () => ++reads === 1 ? { revision: 0, entries: [] } : new Promise(resolve => { late = resolve; }),
  });
  await emit('open-lexicon');
  await id('tab-history').click();
  await id('lex-stats-open').click();
  const back = id('stats-back').click();
  await flush();
  assert.equal(reads, 2);
  await button(id, '#mixed').click();
  late({ revision: 1, entries: [] });
  await back;
  assert.equal(id('tab-words').getAttribute('aria-selected'), 'true');
  assert.equal(id('lex-tag').value, 'mixed');
  assert.deepEqual(words(id), ['port', 'sea']);
});

test('a real tag named no tags stays distinct from the untagged filter', async () => {
  const data = [
    { ...word, tags: [' No Tags ', 'no tags'] },
    { ...word, word: 'second', tags: ['  '] },
  ];
  const { id } = await app({
    lexicon_list: () => structuredClone(data),
    vocabulary_stats: () => ({ ...before, total: 2, due: 2, tags: { 'no tags': single }, untagged: single }),
  });
  await id('lex-stats-open').click();
  assert.deepEqual(names(id), ['#no tags', 'No tags']);
  await button(id, '#no tags').click();
  assert.deepEqual(words(id), ['river']);
  assert.equal(id('lex-list').querySelectorAll('.tagchip').length, 1);
  await id('lex-stats-open').click();
  await button(id, 'No tags').click();
  assert.deepEqual(words(id), ['second']);
});

test('Stats Back returns to the wordbook page that was open before the stats visit', async () => {
  const data = Array.from({ length: 81 }, (_, i) => ({
    word: 'page-' + i, gloss: 'meaning', note: '', tags: ['study'], sightings: [], encounters: 1,
    last_seen: i, due: 0, stage: 0,
  }));
  const { id, emit } = await start('index', {}, {
    history_list: () => ({ revision: 0, entries: [] }),
    lexicon_list: () => structuredClone(data),
    vocabulary_stats: () => ({ total: 81, due: 81, mastered: 0, learning: 81, archived: 0,
      tags: { study: { ...empty, active: 81, due: 81 } }, untagged: empty }),
  });
  await emit('open-lexicon');
  await id('lex-next').click();
  assert.equal(id('lex-range').textContent, '41–80 of 81');
  await id('lex-stats-open').click();
  await id('stats-back').click();
  assert.equal(id('lex-range').textContent, '41–80 of 81');
  assert.equal(id('lex-list').firstElementChild.dataset.word, 'page-40');
});

test('a tag row starts its filtered wordbook at page one after a paged list', async () => {
  const data = Array.from({ length: 81 }, (_, i) => ({
    word: 'tag-page-' + i, gloss: 'meaning', note: '', tags: ['study'], sightings: [], encounters: 1,
    last_seen: i, due: 0, stage: 0,
  }));
  const { id, emit } = await start('index', {}, {
    history_list: () => ({ revision: 0, entries: [] }),
    lexicon_list: () => structuredClone(data),
    vocabulary_stats: () => ({ total: 81, due: 81, mastered: 0, learning: 81, archived: 0,
      tags: { study: { ...empty, active: 81, due: 81 } }, untagged: empty }),
  });
  await emit('open-lexicon');
  await id('lex-next').click();
  await id('lex-stats-open').click();
  await button(id, '#study').click();
  assert.equal(id('lex-range').textContent, '1–40 of 81');
  assert.equal(id('lex-list').firstElementChild.dataset.word, 'tag-page-80');
});

for (const [locale, index] of [['en', 0], ['zh-CN', 1], ['zh-TW', 2]]) {
  test(locale + ' tag jump keeps a localized retry prompt after a failed read', async () => {
    let reads = 0;
    const { id } = await start('index', { ui_lang: locale }, {
      history_list: () => ({ revision: 0, entries: [] }),
      lexicon_list: () => { if (++reads === 1) throw new Error('offline'); return entries(); },
      vocabulary_stats: () => snapshot,
    });
    await id('lex-stats-open').click();
    await button(id, '#water').click();
    assert.equal(id('stats-mastery-error').hidden, false);
    assert.equal(id('stats-mastery-error').textContent, messages.tagOpenError[index]);
    await button(id, '#water').click();
    assert.equal(id('view-lexicon').hidden, false);
    assert.equal(id('lex-tag').value, 'water');
  });
}

test('saving an existing tag with separators keeps each stored tag intact', async () => {
  const original = { ...entries()[0], tags: ['comma,tag', 'semi;tag'] };
  let sent;
  const { id, emit } = await start('index', {}, {
    history_list: () => ({ revision: 0, entries: [] }),
    lexicon_list: () => [structuredClone(original)],
    lexicon_update: update => { sent = structuredClone(update); return { ...original, ...update }; },
  });
  await emit('open-lexicon');
  const item = id('lex-list').firstElementChild;
  item.click();
  await item.querySelector('.e-save').onclick();
  assert.deepEqual(sent.tags, original.tags);
});

test('an older save settling after delete cannot restore the deleted row', async () => {
  let finishSave, finishDelete;
  const original = structuredClone(entries()[0]);
  const { id, emit } = await start('index', {}, {
    history_list: () => ({ revision: 0, entries: [] }),
    lexicon_list: () => [structuredClone(original)],
    lexicon_update: () => new Promise(resolve => { finishSave = () => resolve(original); }),
    lexicon_delete: () => new Promise(resolve => { finishDelete = resolve; }),
  });
  await emit('open-lexicon');
  const item = id('lex-list').firstElementChild;
  item.click();
  const saving = item.querySelector('.e-save').onclick();
  const deleting = item.querySelector('.del').onclick();
  finishDelete();
  await deleting;
  finishSave();
  await saving;
  assert.equal(id('lex-list').children.length, 0);
});

test('a newer save on a replacement row survives an older delete reply', async () => {
  let finishOld, finishDelete, finishNew, reads = 0;
  const original = structuredClone(entries()[0]);
  const sent = [];
  const { id, emit } = await start('index', {}, {
    history_list: () => ({ revision: 0, entries: [] }),
    lexicon_list: () => [{ ...structuredClone(original), note: reads++ ? 'replacement' : '' }],
    vocabulary_stats: () => snapshot,
    lexicon_update: update => {
      sent.push(structuredClone(update));
      return new Promise(resolve => {
        if (sent.length === 1) finishOld = () => resolve({ ...original, ...update });
        else finishNew = () => resolve({ ...original, ...update });
      });
    },
    lexicon_delete: () => new Promise(resolve => { finishDelete = resolve; }),
  });
  await emit('open-lexicon');
  const first = id('lex-list').firstElementChild;
  first.click();
  first.querySelector('.e-note').value = 'old save';
  first.querySelector('.e-note').oninput();
  const oldSaving = first.querySelector('.e-save').onclick();
  const deleting = first.querySelector('.del').onclick();
  await id('lex-stats-open').click();
  await id('stats-back').click();
  const replacement = id('lex-list').firstElementChild;
  replacement.click();
  replacement.querySelector('.e-note').value = 'new save';
  replacement.querySelector('.e-note').oninput();
  const newSaving = replacement.querySelector('.e-save').onclick();
  finishDelete();
  finishOld();
  finishNew();
  await Promise.all([oldSaving, deleting, newSaving]);
  assert.deepEqual(sent.map(update => update.note), ['old save', 'new save']);
  assert.equal(id('lex-list').querySelector('.e-note').value, 'new save');
});
