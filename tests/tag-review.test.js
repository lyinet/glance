const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { lexiconFilterEntries } = require('../ui/lib/helpers.js');
const messages = require('../ui/lib/messages.js');
// lexicon.rs checks the same counts and ordered cards against the native queue.
const sample = require('./fixtures/tag-review.json');

const activity = { added: 0, reviewed: 0 };
const snapshot = (tags = sample.tags) => ({
  total: sample.entries.length, due: 4, learning: 3, archived: 1, mastered: 1,
  today: activity, last_7: activity, last_30: activity, tags, untagged: sample.untagged,
});
const stats = (today_reviewed = 0) => ({ today_reviewed, daily_goal: 15, current_streak: 1, due_count: 99 });
function plan(words, later = []) {
  const as_of = sample.as_of;
  return {
    as_of, ready_count: words.length, next_due: later.length ? as_of + 60 : null,
    items: [...words, ...later].map((word, i) => ({
      word, due: as_of + (i < words.length ? 0 : 60), interval_days: 1,
    })),
    round: {
      progress: stats(),
      cards: words.slice(0, 30).map(word => ({
        word, gloss: 'meaning', definition: '', encounters: 1, added: 1, sightings: [],
        preview: { again: 1, hard: 2, good: 3, easy: 4 },
      })),
    },
  };
}
const app = (handlers = {}, ui_lang, browser) => start('index', { ui_lang }, {
  vocabulary_stats: () => snapshot(),
  echo_tag: ({ tag }) => plan(sample.cards[tag]),
  ...handlers,
}, undefined, undefined, browser);
const rows = id => id('stats-tag-list').children;
const row = (id, name) => rows(id).find(li => li.querySelector('bdi').textContent === '#' + name);
const actions = (id, name) => row(id, name).querySelectorAll('.tag-review-start');
const tagExports = (id, name) => row(id, name).querySelectorAll('.tag-review-export');
const grade = (document, name) => document.querySelectorAll('.rv-grade').find(b => b.dataset.grade === name);

// Independently check the IPC fixture against the Wordbook's due filter.
test('each tag includes each eligible word once, before the first batch is taken', () => {
  for (const [tag, counts] of Object.entries(sample.tags)) {
    const entries = lexiconFilterEntries(sample.entries, { tag });
    const active = entries.filter(e => !e.archived && (e.stage ?? 0) < 8);
    const due = lexiconFilterEntries(sample.entries, { tag, filter: 'due', now: sample.as_of });
    assert.equal(counts.active, active.length, tag);
    assert.equal(counts.due, due.length, tag);
    assert.deepEqual(sample.cards[tag], due.map(e => e.word), tag);
    assert.equal(new Set(sample.cards[tag]).size, counts.due);
  }
  assert.ok(sample.cards.water.includes('river') && sample.cards.travel.includes('river'));
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((lang || 'default English') + ' · active counts, due counts and inactive reasons for every tag', async () => {
    const responses = [snapshot(), snapshot({}), { ...snapshot({}), total: 0 }, { ...snapshot(), tags: undefined }];
    const { id, locale } = await app({ vocabulary_stats: () => responses.shift() }, lang);
    await id('lex-stats-open').click();
    assert.equal(locale(), lang || 'en');
    assert.equal(id('stats-tags').hidden, false);
    assert.equal(id('stats-tags-title').textContent, messages.tagReview[i]);
    assert.equal(id('stats-tags-note').textContent, messages.tagReviewNote[i]);
    assert.equal(id('stats-tags-empty').hidden, true);
    assert.deepEqual(rows(id).map(li => li.querySelector('bdi').textContent), Object.keys(sample.tags).map(t => '#' + t));
    const reasons = { done: 'tagReviewMastered', mixed: 'tagReviewInactive', old: 'tagReviewArchived' };
    for (const [tag, { active, due }] of Object.entries(sample.tags)) {
      const reason = due ? 'tagReviewDue' : reasons[tag] || 'tagReviewNoneDue';
      const text = messages.tagReviewActive[i].replace('{count}', active) + ' · ' + messages[reason][i].replace('{count}', due);
      assert.equal(row(id, tag).querySelector('small').textContent, text);
      assert.equal(actions(id, tag).length, due ? 2 : 0);
      if (due) {
        const [review, dictation] = actions(id, tag);
        assert.equal(review.textContent, messages.queueStartAction[i]);
        assert.equal(dictation.textContent, messages.dictationStartAction[i]);
        assert.equal(review.getAttribute('aria-label'), messages.queueStartAction[i] + ' · #' + tag);
      }
    }
    for (let n = 0; n < 2; n++) {
      await id('stats-refresh').click();
      assert.equal(id('stats-tags-empty').hidden, false);
      assert.equal(id('stats-tags-empty').textContent, messages.tagReviewEmpty[i]);
      assert.equal(id('stats-tag-list').hidden, true);
      assert.equal(rows(id).length, 0);
    }
    await id('stats-refresh').click();
    assert.equal(id('stats-tags').hidden, true, 'older snapshot');
  });

  test((lang || 'default English') + ' · tag review saves once, ignores unrelated due words and refreshes both tags', async () => {
    const calls = [], ratings = [];
    const tags = structuredClone(sample.tags);
    const { id, document } = await app({
      vocabulary_stats: () => snapshot(tags),
      echo_tag: ({ tag }) => { calls.push(tag); return plan(sample.cards[tag]); },
      echo_review_grade: ({ word, grade }) => {
        ratings.push([word, grade]);
        for (const tag of [tags.water, tags.travel]) {
          tag.due--;
          tag.reviews++;
          tag.correct++;
        }
        return stats(1);
      },
    }, lang);
    await id('lex-stats-open').click();
    await actions(id, 'water')[0].click();
    assert.deepEqual(calls, ['water']);
    assert.equal(id('rv-tag').textContent, '#water');
    assert.equal(id('rv-tag').hidden, false);
    assert.equal(id('rv-export-tag').hidden, false);
    assert.equal(id('rv-title').textContent, messages.echo[i]);
    assert.equal(id('rv-progress').textContent, '1 / 1');
    await id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'river');
    const saved = grade(document, 'good').click();
    grade(document, 'good').click();
    await saved;
    assert.deepEqual(ratings, [['river', 'good']]);
    assert.equal(id('rv-done').hidden, false);
    assert.equal(id('rv-more').hidden, true);
    await id('rv-quit').click();
    assert.equal(id('view-stats').hidden, false);
    assert.equal(document.activeElement, row(id, 'water'));
    assert.equal(actions(id, 'water').length, 0);
    assert.ok(row(id, 'travel').textContent.includes(messages.tagReviewDue[i].replace('{count}', 1)));
    const groups = id('stats-mastery-list').querySelectorAll('.tag-mastery-row');
    for (const [tag, rate] of [['water', '83%'], ['travel', '57%']]) {
      const group = groups.find(button => button.firstElementChild.textContent === '#' + tag);
      assert.equal(group.lastElementChild.lastElementChild.textContent, rate);
    }
  });
}

test('dictation follows the selected tag, never grades skips and returns to stats on Escape', async () => {
  const ratings = [];
  const { id, keydown, document } = await app({
    echo_review_grade: ({ word, grade }) => { ratings.push([word, grade]); return stats(1); },
  });
  await id('lex-stats-open').click();
  await actions(id, 'travel')[1].click();
  assert.equal(id('rv-title').textContent, messages.dictationReview[0]);
  assert.equal(id('rv-tag').textContent, '#travel');
  assert.equal(id('rv-progress').textContent, '1 / 2');
  assert.equal(id('rv-word').textContent, '');
  id('rv-dictation-input').value = ' RIVER ';
  await id('rv-dictation-check').click();
  assert.equal(id('rv-progress').textContent, '2 / 2');
  await id('rv-dictation-skip').click();
  assert.deepEqual(ratings, [['river', 'good']]);
  assert.equal(id('rv-done').hidden, false);
  keydown('Escape');
  await flush();
  assert.equal(document.activeElement, row(id, 'travel'));
});

test('a tag round rereads its due count after time crosses the next due boundary', async () => {
  let now = sample.as_of * 1000, calls = 0;
  const tags = structuredClone(sample.tags);
  const { id, document } = await app({
    vocabulary_stats: () => snapshot(tags),
    echo_tag: () => {
      calls++;
      return calls === 1 ? plan(['river'], ['tide']) : plan(['tide']);
    },
    echo_review_grade: () => {
      now += 60 * 1000;
      tags.water.due = 1;
      return stats(1);
    },
  }, 'en', { Date: class extends Date { static now() { return now; } } });
  await id('lex-stats-open').click();
  await actions(id, 'water')[0].click();
  await id('rv-show').click();
  await grade(document, 'good').click();
  await flush();
  assert.equal(calls, 2);
  assert.equal(id('rv-more').hidden, false);
  assert.equal(id('rv-more').textContent, messages.reviewMore[0].replace('{count}', 1));
});

test('a failed direct tag dictation reload keeps dictation mode until it has a batch', async () => {
  let calls = 0;
  const { id } = await app({
    echo_tag: () => {
      if (++calls === 1) throw new Error('offline');
      return plan(['river']);
    },
  });
  await id('lex-stats-open').click();
  await id('stats-tag-list').children.find(li => li.querySelector('bdi').textContent === '#water')
    .querySelectorAll('.tag-review-start')[1].click();
  assert.equal(id('rv-reload').hidden, false);
  await id('rv-reload').click();
  assert.equal(id('rv-title').textContent, messages.dictationReview[0]);
  assert.equal(id('rv-dictation-input').hidden, false);
  assert.equal(id('rv-prompt').hidden, true);
  assert.equal(id('rv-answer').hidden, true);
  assert.equal(id('rv-today').hidden, true);
});

test('a failed direct tag dictation reload shows the empty state only when no due words remain', async () => {
  let calls = 0;
  const { id } = await app({
    echo_tag: () => {
      if (++calls === 1) throw new Error('offline');
      return plan([]);
    },
  });
  await id('lex-stats-open').click();
  await actions(id, 'water')[1].click();
  assert.equal(id('rv-reload').hidden, false);
  await id('rv-reload').click();
  assert.equal(id('queue-empty').hidden, false);
  assert.equal(id('rv-card').hidden, true);
  assert.equal(id('rv-dictation').hidden, true);
});

test('exit requested during a delayed rating waits for the write and refreshes tag stats', async () => {
  const tags = structuredClone(sample.tags);
  let finish, statsReads = 0;
  const { id, document } = await app({
    vocabulary_stats: () => { statsReads++; return snapshot(tags); },
    echo_review_grade: () => new Promise(resolve => { finish = () => {
      tags.water.due = 0;
      resolve(stats(1));
    }; }),
  });
  await id('lex-stats-open').click();
  await actions(id, 'water')[0].click();
  await id('rv-show').click();
  const saving = grade(document, 'good').click();
  await id('rv-quit').click();
  assert.equal(id('view-review').hidden, false);
  finish();
  await saving;
  assert.equal(id('view-stats').hidden, false);
  assert.equal(statsReads, 2);
  assert.equal(actions(id, 'water').length, 0);
});

test('tag Anki export filters one tag, reports an empty tag, and exposes both entry points', async () => {
  const calls = [];
  const { id } = await app({
    lexicon_export_tag_tsv: ({ tag }) => {
      calls.push(tag);
      if (tag === 'empty') throw 'empty';
      return 'Downloads/water.tsv';
    },
  });
  await id('lex-stats-open').click();
  assert.equal(tagExports(id, 'water').length, 1);
  await tagExports(id, 'water')[0].click();
  assert.deepEqual(calls, ['water']);
  assert.ok(id('stats-tag-message').textContent.includes('Downloads/water.tsv'));
  await actions(id, 'water')[0].click();
  assert.equal(id('rv-export-tag').hidden, false);
  await id('rv-export-tag').click();
  assert.deepEqual(calls, ['water', 'water']);
});

test('switching from a revealed card to another tag’s dictation clears the old answer', async () => {
  const { id, keydown } = await app();
  await id('lex-stats-open').click();
  await actions(id, 'water')[0].click();
  await id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'river');
  await id('rv-quit').click();
  await actions(id, 'travel')[1].click();
  assert.equal(id('rv-tag').textContent, '#travel');
  assert.equal(id('rv-answer').hidden, true);
  for (const key of ['rv-word', 'rv-prompt', 'rv-gloss', 'rv-def']) assert.equal(id(key).textContent, '');
  assert.equal(id('rv-dictation-gloss').textContent, 'meaning');
  keydown('Escape');
  await flush();
  assert.equal(id('view-stats').hidden, false);
});

test('Continue fetches a fresh batch for the same tag and never shows the whole book count', async () => {
  const calls = [], rated = [];
  const words = Array.from({ length: 31 }, (_, i) => 'word' + i);
  const { id, document } = await app({
    vocabulary_stats: () => snapshot({ large: { active: 31, due: 31 } }),
    echo_tag: ({ tag }) => { calls.push(tag); return plan(words.slice(rated.length)); },
    echo_review_grade: ({ word }) => { rated.push(word); return stats(rated.length); },
  });
  await id('lex-stats-open').click();
  await actions(id, 'large')[0].click();
  for (let n = 0; n < 30; n++) {
    await id('rv-show').click();
    await grade(document, 'good').click();
  }
  await flush();
  assert.deepEqual(rated, words.slice(0, 30));
  assert.equal(id('rv-more').hidden, false);
  assert.equal(id('rv-more').textContent, messages.reviewMore[0].replace('{count}', 1));
  await id('rv-more').click();
  await id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'word30');
  assert.deepEqual(calls, ['large', 'large', 'large']);
});

test('load retry, scheduled refresh, queue and stale rating keep the tag even when no cards remain', async () => {
  const calls = [], timers = [];
  const { id, document } = await app({
    echo_tag: ({ tag }) => {
      calls.push(tag);
      if (calls.length === 1) throw new Error('offline');
      if (calls.length === 2) return plan([], ['river']);
      if (calls.length === 6) return plan([]);
      return plan(['river']);
    },
    echo_review_grade: () => { throw 'reviewChanged'; },
  }, 'en', {
    Date: class extends Date { static now() { return sample.as_of * 1000; } },
    setTimeout: (fn, ms) => timers.push([fn, ms]),
  });
  await id('lex-stats-open').click();
  await actions(id, 'water')[0].click();
  assert.equal(id('rv-reload').hidden, false);
  await id('rv-reload').click();
  assert.equal(id('queue-start').hidden, true);
  assert.equal(id('queue-dictation').hidden, true);
  assert.equal(id('queue-empty').hidden, false);
  assert.ok(id('queue-empty').textContent.includes(messages.tagReviewNoneDue[0]));
  await timers.find(([, ms]) => ms === 60000)[0]();
  await id('queue-start').click();
  await id('rv-queue').click();
  await id('rv-refresh').click();
  await id('queue-start').click();
  await id('rv-show').click();
  await grade(document, 'good').click();
  assert.equal(id('rv-status').textContent, messages.reviewChanged[0]);
  await id('rv-reload').click();
  assert.equal(id('queue-empty').textContent, messages.tagReviewNoneDue[0]);
  assert.deepEqual(calls, Array(6).fill('water'));
});

test('a literal tag and a late reply cannot leak into a subsequent ordinary queue', async () => {
  const name = '<b> & "字"';
  let finish, selected;
  const { id } = await app({
    vocabulary_stats: () => snapshot({ [name]: { active: 1, due: 1 } }),
    echo_tag: ({ tag }) => { selected = tag; return new Promise(resolve => { finish = resolve; }); },
    echo_today: () => plan(['ordinary']),
  });
  await id('lex-stats-open').click();
  assert.equal(row(id, name).querySelector('bdi').children.length, 0);
  const late = actions(id, name)[0].click();
  assert.equal(selected, name);
  assert.equal(id('rv-tag').textContent, '#' + name);
  await id('rv-quit').click();
  assert.equal(id('wrong-start').disabled, false, 'leaving a pending tag request unlocks other modes');
  assert.equal(id('wrong-dictation').disabled, false);
  await id('lex-today').click();
  finish(plan(['old']));
  await late;
  assert.equal(id('rv-tag').hidden, true);
  assert.equal(id('rv-tag').textContent, '');
  assert.equal(id('queue-rows').firstElementChild.firstElementChild.textContent, 'ordinary');
});
