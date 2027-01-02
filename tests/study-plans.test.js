const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const tagCounts = { active: 2, due: 2, mastered: 0, archived: 0, reviews: 0, correct: 0 };
const snapshot = (tag_plans = [], names = ['water', 'travel']) => ({
  total: names.length * 2, due: names.length * 2, learning: 0, archived: 0, mastered: 0,
  tags: Object.fromEntries(names.map(name => [name, tagCounts])), tag_plans,
});
const plan = (values = {}) => ({
  tag: 'water', new_limit: 1, review_limit: 5, new_done: 0, review_done: 0, ...values,
});
const progress = (today_reviewed = 0) => ({ today_reviewed, current_streak: 1, daily_goal: 15, due_count: 2 });
const card = word => ({
  word, gloss: 'meaning', definition: '', encounters: 1, added: 1, sightings: [],
  preview: { again: 1, hard: 2, good: 3, easy: 4 },
});
function queue(blocked) {
  return {
    as_of: Math.floor(Date.now() / 1000), ready_count: 2,
    items: ['river', 'lake'].map(word => ({ word, due: 1, interval_days: 1, plan_blocked: blocked })),
    round: {
      cards: blocked ? [] : [card('river')], progress: progress(+blocked),
      plan: { eligible: blocked ? 0 : 1, blocked_new: 'water', blocked_review: null },
    },
  };
}
const app = (ui_lang, handlers, browser) => start('index', { ui_lang }, {
  lexicon_list: () => [], vocabulary_stats: () => snapshot(), ...handlers,
}, undefined, undefined, browser);
const input = (node, value) => { node.value = String(value); node.oninput(); };
const toHome = async id => {
  await id('stats-back').click();
  await id('btn-book').click();
  await flush();
  assert.equal(id('view-main').hidden, false);
};
const label = (key, i, done, limit) => messages[key][i].replace('{done}', done).replace('{limit}', limit);

test('an older home response cannot replace a new UTC day, and refresh retries a failed read', async () => {
  let now = Date.UTC(2027, 0, 1, 23, 59, 59), reads = 0, late;
  const timers = new Set();
  const { id, window } = await app('en', {
    tag_plans: () => {
      if (++reads === 1) throw new Error();
      if (reads === 2) return [plan({ new_done: 1 })];
      if (reads === 3) return new Promise(resolve => { late = resolve; });
      return [plan()];
    },
  }, {
    Date: class extends Date { static now() { return now; } },
    setTimeout(run, delay) { const job = { run, delay }; timers.add(job); return job; },
    clearTimeout(job) { timers.delete(job); },
  });
  assert.equal(id('home-plan-error').hidden, false);
  assert.equal(id('home-plan-empty').hidden, true);
  await id('home-plan-refresh').click();
  assert.equal(id('home-plan-error').hidden, true);
  assert.ok(id('home-plan-list').textContent.includes('New 1/1'));
  const first = [...timers].find(job => job.delay === 1000);
  now += 1000;
  const pending = first.run();
  window.dispatchEvent({ type: 'focus' });
  await flush();
  late([plan({ new_done: 1 })]);
  await pending;
  assert.equal(reads, 4);
  assert.ok(id('home-plan-list').textContent.includes('New 0/1'));
  assert.ok(!id('home-plan-list').textContent.includes(messages.planReached[0]));
  assert.ok([...timers].some(job => job.delay === 86_400_000));
});

test('a failed save keeps the draft and a delayed retry locks all plan controls', async () => {
  let writes = 0, resolve;
  const { id } = await app('en', {
    vocabulary_stats: () => snapshot([plan()], ['water']),
    set_tag_plan: () => {
      if (++writes === 1) throw 'planSaveFailed';
      return new Promise(done => { resolve = done; });
    },
  });
  await id('lex-stats-open').click();
  input(id('plan-new'), 7);
  await id('plan-save').click();
  assert.equal(id('plan-status').textContent, messages.planSaveFailed[0]);
  assert.ok(id('stats-plan-list').textContent.includes('New 0/1'));
  await id('stats-refresh').click();
  assert.equal(id('plan-new').value, '7');
  const pending = id('plan-save').click();
  for (const control of ['plan-new', 'plan-review', 'plan-tag', 'plan-remove', 'plan-save']) {
    assert.equal(id(control).disabled, true, control);
  }
  await id('plan-save').click();
  await id('plan-remove').click();
  assert.equal(writes, 2);
  resolve([plan({ new_limit: 7 })]);
  await pending;
  assert.equal(id('plan-save').disabled, false);
  assert.ok(id('stats-plan-list').textContent.includes('New 0/7'));
  assert.equal(id('plan-status').textContent, messages.planSaved[0]);
});

test('an older Stats read cannot overwrite a newly saved limit', async () => {
  let finishRead, finishSave, calls = 0;
  const { id } = await app('en', {
    vocabulary_stats: () => ++calls === 1 ? snapshot() : new Promise(resolve => { finishRead = resolve; }),
    set_tag_plan: () => new Promise(resolve => { finishSave = resolve; }),
  });
  await id('lex-stats-open').click();
  const write = id('plan-save').click();
  const read = id('stats-refresh').click();
  finishSave([plan({ tag: 'travel', new_limit: 5 })]);
  await write;
  finishRead(snapshot());
  await read;
  assert.equal(id('plan-empty').hidden, true);
  assert.ok(id('stats-plan-list').textContent.includes('#travel'));
});

test('a capped ordinary round and a late native limit error have distinct, actionable states', async () => {
  let reloaded = false;
  const page = await app('zh-CN', {
    echo_round: () => reloaded ? queue(true).round : queue(false).round,
    echo_review_grade: () => { throw 'planReviewReached'; },
  });
  const { id, document } = page;
  await id('lex-review').click();
  await id('rv-show').click();
  await document.querySelectorAll('.rv-grade')[1].click();
  assert.equal(id('rv-status').textContent, messages.planReviewReached[1]);
  assert.equal(id('rv-reload').hidden, false);
  assert.equal(id('rv-goal-meter').value, 0);
  reloaded = true;
  await id('rv-reload').click();
  assert.ok(id('rv-done').textContent.includes(messages.planNoneLeft[1]));
  assert.equal(id('rv-more').hidden, true);
  assert.equal(id('rv-receipt').hidden, true);
});

test('a capped direct Echo round offers newly available cards at UTC midnight', async () => {
  let now = Date.UTC(2027, 0, 1, 23, 59, 59), rounds = 0;
  const timers = new Set();
  const { id } = await app('en', {
    echo_round: () => queue(++rounds === 1).round,
    echo_stats: () => progress(0),
  }, {
    Date: class extends Date { static now() { return now; } },
    setTimeout(run, delay) { const job = { run, delay }; timers.add(job); return job; },
    clearTimeout(job) { timers.delete(job); },
  });
  await id('lex-review').click();
  assert.ok(id('rv-done').textContent.includes(messages.planNoneLeft[0]));
  const boundary = [...timers].find(job => job.delay === 1000);
  now += 1000;
  await boundary.run();
  await flush();
  assert.equal(rounds, 2);
  assert.equal(id('rv-card').hidden, false);
  assert.equal(id('rv-goal-meter').value, 0);
  assert.equal(id('rv-progress').textContent, '1 / 1');
});

test('a late undo after switching to home refreshes the plan and discards the invalid receipt comparison', async () => {
  let used = false, finish;
  const { id, document } = await app('en', {
    echo_round: () => ({ cards: [card('river')], progress: progress(+used) }),
    tag_plans: () => [plan({ new_done: +used })],
    echo_review_grade: () => { used = true; return { ...progress(1), undo_id: '1' }; },
    echo_undo_grade: () => new Promise(resolve => {
      finish = () => { used = false; resolve(progress(0)); };
    }),
  });
  async function complete() {
    await id('lex-review').click();
    await id('rv-show').click();
    await document.querySelectorAll('.rv-grade')[2].click();
  }
  await complete();
  const action = id('rv-undo').click();
  await id('btn-book').click();
  await id('btn-book').click();
  await flush();
  assert.ok(id('home-plan-list').textContent.includes('New 1/1'));
  finish();
  await action;
  await flush();
  assert.equal(id('view-main').hidden, false);
  assert.ok(id('home-plan-list').textContent.includes('New 0/1'));
  await complete();
  assert.equal(id('rv-receipt-compare').hidden, true);
});

test('an overdue subset keeps the original due second after a plan skips an earlier word', async () => {
  const today = queue(false);
  today.items.push({ word: 'sea', due: 3, interval_days: 1 });
  today.items[0].plan_blocked = true;
  today.items[1].due = 2;
  today.ready_count = 3;
  const seen = [];
  const { id, document } = await app('en', {
    echo_today: () => today,
    echo_overdue_round: ({ items }) => {
      seen.push(items.map(pair => pair.join('/')).join(','));
      return { ...today.round, cards: [card('sea')] };
    },
    echo_review_grade: ({ word, overdue }) => { seen.push(word + '/' + overdue.due); return progress(1); },
  });
  await id('lex-today').click();
  await id('queue-overdue').click();
  await id('rv-show').click();
  await document.querySelectorAll('.rv-grade')[1].click();
  assert.deepEqual(seen, ['lake/2,sea/3', 'sea/3']);
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((lang || 'default English') + ' · create, edit, view and remove a tag plan from home', async () => {
    let plans = [];
    const writes = [];
    const { id, locale, document } = await app(lang, {
      tag_plans: () => plans,
      vocabulary_stats: () => snapshot(plans),
      set_tag_plan: ({ tag, limits }) => {
        writes.push([tag, limits?.new_limit, limits?.review_limit]);
        plans = limits ? [plan({ tag, ...limits, new_done: 2 })] : [];
        return plans;
      },
    });
    assert.equal(locale(), lang || 'en');
    assert.equal(id('home-plans').hidden, false);
    assert.equal(id('home-plan-empty').hidden, false);
    assert.equal(id('home-plan-empty').textContent, messages.planEmpty[i]);
    await id('home-plan-manage').click();
    assert.equal(document.activeElement, id('plan-tag'));
    assert.deepEqual(id('plan-tag').children.map(item => item.value), ['travel', 'water']);
    assert.equal(id('plan-empty').hidden, false);
    assert.equal(id('plan-remove').hidden, true);
    id('plan-tag').value = 'water';
    id('plan-tag').onchange();
    input(id('plan-new'), 3);
    input(id('plan-review'), 0);
    await id('plan-save').click();
    assert.equal(id('plan-status').textContent, messages.planSaved[i]);
    assert.equal(id('plan-remove').hidden, false);
    assert.equal(id('plan-empty').hidden, true);
    assert.ok(id('stats-plan-list').textContent.includes(label('planNewProgress', i, 2, 3)));
    assert.ok(id('stats-plan-list').textContent.includes(messages.planReached[i]));
    await toHome(id);
    const row = id('home-plan-list').firstElementChild;
    assert.equal(row.firstElementChild.textContent, '#water');
    assert.ok(row.textContent.includes(label('planNewProgress', i, 2, 3)));
    assert.ok(row.textContent.includes(label('planReviewProgress', i, 0, 0)));
    assert.ok(row.textContent.includes(messages.planReached[i]));
    await id('home-plan-manage').click();
    await id('stats-plan-list').firstElementChild.lastElementChild.click();
    assert.equal(id('plan-new').value, '3');
    input(id('plan-new'), 1);
    input(id('plan-review'), 999);
    await id('plan-save').click();
    assert.ok(id('stats-plan-list').textContent.includes(label('planNewProgress', i, 2, 1)));
    assert.ok(id('stats-plan-list').textContent.includes(messages.planReached[i]));
    await id('plan-remove').click();
    assert.equal(id('plan-status').textContent, messages.planRemoved[i]);
    assert.equal(id('plan-empty').hidden, false);
    await toHome(id);
    assert.equal(id('home-plan-empty').hidden, false);
    assert.equal(id('home-plan-list').children.length, 0);
    assert.deepEqual(writes, [['water', 3, 0], ['water', 1, 999], ['water', undefined, undefined]]);
  });

  test((lang || 'default English') + ' · plan exhaustion hides unavailable starts, undo releases the last slot', async () => {
    let used = false, gradeCalls = 0;
    const calls = [];
    const { id, document } = await app(lang, {
      tag_plans: () => [plan({ new_done: +used })],
      vocabulary_stats: () => snapshot([plan({ new_done: +used })]),
      echo_tag: ({ tag }) => { calls.push(tag); return queue(used); },
      echo_review_grade: () => { used = true; return { ...progress(1), undo_id: String(++gradeCalls) }; },
      echo_undo_grade: () => { used = false; return progress(); },
    });
    await id('home-plan-list').firstElementChild.lastElementChild.click();
    assert.equal(id('rv-tag').textContent, '#water');
    assert.equal(id('rv-progress').textContent, '1 / 1');
    assert.equal(id('rv-plan-note').textContent, messages.planNewBlocked[i].replace('{tag}', 'water'));
    const rate = async () => {
      await id('rv-show').click();
      await document.querySelectorAll('.rv-grade')[2].click();
      await flush();
      assert.equal(id('rv-more').hidden, true);
      assert.equal(id('rv-receipt-completed').textContent, '1');
    };
    await rate();
    await id('rv-undo').click();
    assert.equal(id('rv-goal-meter').value, 0);
    assert.equal(id('rv-receipt').hidden, true);
    await rate();
    await id('rv-quit').click();
    await toHome(id);
    assert.ok(id('home-plan-list').textContent.includes(label('planNewProgress', i, 1, 1)));
    assert.ok(id('home-plan-list').textContent.includes(messages.planReached[i]));
    await id('home-plan-list').firstElementChild.lastElementChild.click();
    assert.equal(id('queue-start').hidden, true);
    assert.equal(id('queue-dictation').hidden, true);
    assert.equal(id('queue-overdue').disabled, true);
    assert.equal(id('queue-empty').hidden, false);
    assert.equal(id('queue-empty').textContent, messages.planNoneLeft[i]);
    assert.equal(id('queue-rows').children.length, 2);
    assert.equal(id('rv-card').hidden, true);
    assert.deepEqual(calls, ['water', 'water', 'water', 'water']);
  });

  test((lang || 'default English') + ' · no tags, orphaned plans and input bounds have specific feedback', async () => {
    let tags = [], plans = [], writes = 0;
    const { id } = await app(lang, {
      vocabulary_stats: () => snapshot(plans, tags),
      set_tag_plan: () => { writes++; return []; },
    });
    await id('lex-stats-open').click();
    assert.equal(id('plan-editor').hidden, true);
    assert.equal(id('plan-no-tags').hidden, false);
    assert.equal(id('plan-no-tags').textContent, messages.tagReviewEmpty[i]);
    plans = [plan()];
    await id('stats-refresh').click();
    assert.equal(id('plan-missing').hidden, false);
    assert.equal(id('plan-save').disabled, true);
    assert.equal(id('plan-remove').hidden, false);
    await id('plan-remove').click();
    assert.equal(id('plan-editor').hidden, true);
    tags = ['new'];
    plans = [];
    await id('stats-refresh').click();
    for (const key of ['plan-new', 'plan-review']) {
      for (const value of ['', ' ', -1, 0.5, 1000, '1e1']) {
        input(id(key), value);
        await id('plan-save').click();
        assert.equal(id(key).getAttribute('aria-invalid'), 'true');
        assert.equal(id('plan-status').textContent, messages.planInvalid[i]);
      }
      input(id(key), 3);
    }
    assert.equal(writes, 1);
  });
}
