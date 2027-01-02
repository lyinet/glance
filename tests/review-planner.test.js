// Synthetic UTC schedules only. Exercise the real Wordbook and goal views.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const dayMs = 86400000;
const leap = Date.UTC(2024, 1, 28, 23, 59, 59);
const date = (now, i) => new Date(now + i * dayMs).toISOString().slice(0, 10);
const format = (key, i, args) => messages[key][i].replace(/\{(\w+)\}/g, (_, name) => args[name]);

function forecast(minutes = 5, goal = 15, now = leap, empty = false) {
  // Four ratings already done. A burst on Feb 29 then a light March 1.
  const demand = empty ? [] : [12, 29, 4];
  const capacity = Math.floor(minutes * 60 / 9);
  const suggested = empty ? null : Math.min(29, capacity);
  let before = 0, after = 0;
  const days = Array.from({ length: 14 }, (_, i) => {
    const due = demand[i] || 0, done = i ? 0 : 4;
    before = Math.max(0, before + due - (goal - done));
    after = Math.max(0, after + due - ((suggested ?? goal) - done));
    return { date: date(now, i), due, high_risk: !empty && i === 1 ? 3 : 0,
      current_backlog: before, suggested_backlog: after };
  });
  return { minutes, seconds_per_review: 9, capacity, current_goal: goal, suggested_goal: suggested,
    today_reviewed: 4, overdue: empty ? 0 : 3, days };
}

function stats(now, daily_goal) {
  const recent_reviews = Array.from({ length: 7 }, (_, i) =>
    ({ date: date(now, i - 6), reviewed: i === 6 ? 4 : 0 }));
  return { daily_goal, recent_reviews, current_streak: 1, today: { added: 0, reviewed: 4 },
    total: 0, archived: 0, learning: 0, mastered: 0, due: 0,
    last_7: { added: 0, reviewed: 4 }, last_30: { added: 0, reviewed: 4 } };
}

async function open({ ui_lang, handlers = {}, clock = () => leap, browser = {} } = {}) {
  let goal = 15;
  const reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    review_goal_forecast: ({ minutes }) => {
      reads.push(minutes);
      return forecast(minutes, goal, clock());
    },
    apply_review_goal: ({ preview }) => {
      writes.push(structuredClone(preview));
      goal = preview.suggested_goal;
      return { daily_goal: goal, today_reviewed: 4 };
    },
    vocabulary_stats: () => stats(clock(), goal),
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return clock(); } }, ...browser });
  const { id } = app;
  await id('btn-book').click();
  assert.equal(id('view-lexicon').hidden, false);
  await id('lex-planner').click();
  assert.equal(id('view-planner').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  const get = key => id('planner-' + key);
  const edit = value => {
    get('minutes').value = value;
    get('minutes').oninput();
  };
  return { ...app, reads, writes, get, edit };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('review planner · ' + (lang || 'default English') + ' · UTC heat, minute budget, one click and saved goal in Stats', async () => {
    const { id, get, locale, document, keydown, reads, writes, edit } = await open({ ui_lang: lang });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-planner').textContent, messages.plannerTitle[i]);
    assert.equal(document.activeElement, get('minutes'));
    assert.deepEqual(reads, [5]);
    assert.equal(get('range').textContent, '2024-02-28 – 2024-03-12');
    assert.equal(get('current').textContent, '15');
    assert.equal(get('suggested').textContent, '29');
    assert.equal(get('current-risk').textContent, format('plannerCarry', i, { days: 3, left: 0 }));
    assert.equal(get('suggested-risk').textContent, messages.plannerClear[i]);
    assert.equal(get('totals').textContent, format('plannerTotals', i, { total: 45, overdue: 3, done: 4 }));
    const rows = get('days').children;
    assert.equal(rows.length, 14);
    assert.equal(rows[0].getAttribute('aria-current'), 'date');
    for (const [j, row] of rows.entries()) {
      assert.equal(row.children[0].firstElementChild.getAttribute('datetime'), date(leap, j));
      assert.equal(row.classList.contains('over'), j === 1);
    }
    assert.ok(rows[0].classList.contains('heat-2'));
    assert.ok(rows[2].classList.contains('heat-1'));
    assert.ok(rows[3].classList.contains('heat-0'));
    const peak = rows[1].children;
    assert.equal(peak[1].firstElementChild.firstElementChild.firstElementChild.style.width, '100%');
    assert.deepEqual(peak.slice(1).map(n => n.textContent), ['29', '3', '15', '0']);
    assert.ok(peak[3].classList.contains('carry'));
    edit('3');
    assert.equal(get('status').textContent, messages.plannerDraft[i]);
    assert.equal(get('data').hidden, true);
    await get('apply').click();
    assert.deepEqual(writes, []);
    await get('preview').click();
    assert.deepEqual(reads, [5, 3]);
    assert.equal(get('suggested').textContent, '20');
    assert.equal(get('estimate').textContent, format('plannerEstimate', i, { seconds: 9, minutes: 3, capacity: 20 }));
    assert.equal(get('suggested-risk').textContent, format('plannerCarry', i, { days: 1, left: 0 }));
    assert.equal(get('days').children[1].lastElementChild.textContent, '9');
    assert.equal(get('apply').hidden, false);
    assert.equal(get('apply').textContent, format('plannerApply', i, { goal: 20 }));
    await get('apply').click();
    assert.deepEqual(writes, [forecast(3)]);
    assert.equal(get('status').textContent, format('plannerSaved', i, { goal: 20 }));
    assert.equal(get('current').textContent, '20');
    assert.equal(get('days').children[1].children[3].textContent, '9');
    assert.equal(get('apply').hidden, true);
    await get('apply').click();
    assert.equal(writes.length, 1);
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-planner'));
    assert.equal(get('days').children.length, 0);
    await id('lex-stats-open').click();
    await id('stats-goal-edit').click();
    assert.equal(id('stats-goal-input').value, '20');
  });
}

test('review planner · blank, fractional, exponential and out-of-day budgets cannot apply the previous goal', async () => {
  const { get, edit, reads, writes } = await open();
  for (const value of ['', '0', '-1', '2.5', '1e2', '1441']) {
    edit(value);
    await get('preview').click();
    assert.equal(get('minutes').getAttribute('aria-invalid'), 'true');
    assert.equal(get('status').textContent, messages.plannerInvalid[0]);
    await get('apply').click();
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(reads, [5]);
  edit('1');
  const enter = { key: 'Enter', preventDefault() { this.prevented = true; } };
  await get('minutes').onkeydown({ ...enter, repeat: true });
  await get('minutes').onkeydown({ ...enter, isComposing: true });
  await get('minutes').onkeydown(enter);
  assert.equal(enter.prevented, true);
  assert.equal(get('minutes').getAttribute('aria-invalid'), 'false');
  assert.deepEqual(reads, [5, 1]);
  assert.equal(get('suggested').textContent, '6');
  assert.equal(get('suggested-risk').textContent, format('plannerCarry', 0, { days: 8, left: 0 }));
});

test('review planner · empty and matching forecasts remain read-only', async () => {
  let empty = true;
  const { get, writes } = await open({ handlers: { review_goal_forecast: () => forecast(5, 29, leap, empty) } });
  assert.equal(get('days').children.length, 14);
  assert.equal(get('reason').textContent, messages.loadEmpty[0]);
  assert.ok(get('apply').hidden);
  await get('apply').click();
  empty = false;
  await get('preview').click();
  assert.equal(get('reason').textContent, messages.plannerAlready[0]);
  assert.ok(get('apply').hidden);
  await get('apply').click();
  assert.deepEqual(writes, []);
});

test('review planner · bad dates, risk counts, carry and capacity never enable a write', async () => {
  let data;
  const { get, writes } = await open({ handlers: { review_goal_forecast: () => data } });
  for (const damage of [
    plan => { plan.days[1].date = '2024-02-30'; },
    plan => { plan.days[1].date = '2024-03-01'; },
    plan => { plan.days[1].high_risk = 30; },
    plan => { plan.days[3].current_backlog = 17; },
    plan => { plan.capacity = 120; },
    plan => { plan.suggested_goal = 99; },
    plan => { plan.minutes = 3; },
    plan => { plan.days.pop(); },
  ]) {
    data = forecast();
    damage(data);
    await get('preview').click();
    assert.equal(get('status').textContent, messages.plannerLoadFailed[0]);
    assert.equal(get('apply').disabled, true);
    await get('apply').click();
  }
  assert.deepEqual(writes, []);
  data = forecast();
  await get('preview').click();
  assert.equal(get('apply').hidden, false);
});

test('review planner · a forecast in flight at UTC midnight recovers the new day with the edited budget', async () => {
  let now = leap, deliver;
  const budgets = [];
  const { get, edit, writes, window } = await open({ clock: () => now, handlers: {
    review_goal_forecast: ({ minutes }) => {
      budgets.push(minutes);
      const snapshot = forecast(minutes, 15, now);
      if (budgets.length === 2) return new Promise(resolve => { deliver = () => resolve(snapshot); });
      return snapshot;
    },
  } });
  edit('3');
  const loading = get('preview').click();
  now += 1000; // The backend already took its Feb 28 snapshot before the window slept.
  window.dispatchEvent({ type: 'focus' });
  assert.ok(get('apply').disabled);
  deliver();
  await loading;
  assert.equal(get('status').textContent, '');
  assert.equal(get('range').textContent, '2024-02-29 – 2024-03-13');
  assert.deepEqual(budgets, [5, 3, 3]);
  assert.equal(get('suggested').textContent, '20');
  assert.equal(get('days').children.length, 14);
  assert.deepEqual(writes, []);
  await get('apply').click();
  assert.deepEqual(writes, [forecast(3, 15, now)]);
});

test('review planner · a stale replacement after UTC midnight stops after one retry and cannot be applied', async () => {
  let now = leap, calls = 0;
  const { get, writes } = await open({ clock: () => now, handlers: {
    review_goal_forecast: ({ minutes }) => {
      if (++calls === 2) now += 1000;
      return forecast(minutes, 15, leap);
    },
  } });
  await get('preview').click();
  assert.equal(calls, 3);
  assert.equal(get('status').textContent, messages.plannerLoadFailed[0]);
  assert.ok(get('apply').disabled);
  await get('apply').click();
  assert.deepEqual(writes, []);
});

test('review planner · a fresh response across UTC midnight needs no second read', async () => {
  let now = leap, calls = 0;
  const { get, writes } = await open({ clock: () => now, handlers: {
    review_goal_forecast: ({ minutes }) => {
      if (++calls === 2) now += 1000;
      return forecast(minutes, 15, now);
    },
  } });
  await get('preview').click();
  assert.equal(calls, 2);
  assert.equal(get('range').textContent, '2024-02-29 – 2024-03-13');
  assert.deepEqual(writes, []);
});

test('review planner · editing during the midnight retry preserves the newer preview', async () => {
  let now = leap, calls = 0, deliver;
  const { get, edit, writes } = await open({ clock: () => now, handlers: {
    review_goal_forecast: ({ minutes }) => {
      const snapshot = forecast(minutes, 15, now);
      if (++calls === 2) now += 1000;
      if (calls === 3) return new Promise(resolve => { deliver = () => resolve(snapshot); });
      return snapshot;
    },
  } });
  const pending = get('preview').click();
  await flush();
  assert.equal(calls, 3);
  edit('2');
  await get('preview').click();
  deliver();
  await pending;
  assert.equal(get('suggested').textContent, '13');
  await get('apply').click();
  assert.deepEqual(writes, [forecast(2, 15, now)]);
});

test('review planner · crossing UTC midnight before Apply refreshes instead of writing a stale goal', async () => {
  let now = leap;
  const { get, writes, reads, window } = await open({ clock: () => now });
  now += 1000;
  await get('apply').click();
  assert.deepEqual(writes, []);
  assert.equal(get('range').textContent, '2024-02-29 – 2024-03-13');
  now += dayMs;
  window.dispatchEvent({ type: 'focus' });
  await flush();
  assert.equal(get('range').textContent, '2024-03-01 – 2024-03-14');
  assert.deepEqual(reads, [5, 5, 5]);
  await get('apply').click();
  assert.equal(writes[0].days[0].date, '2024-03-01');
});

test('review planner · only a confirmed write updates the goal, retry is safe and concurrent writes are blocked', async () => {
  let fail, attempts = 0;
  const { get, id, keydown } = await open({ handlers: { apply_review_goal: () => {
    if (++attempts === 1) return new Promise((_, reject) => { fail = reject; });
    if (attempts === 2) throw 'plannerChanged';
    if (attempts === 3) return { daily_goal: 15 };
    return { daily_goal: 29 };
  } } });
  const saving = get('apply').click();
  assert.ok(get('apply').disabled);
  assert.ok(get('minutes').disabled);
  await get('apply').click();
  keydown('Escape');
  assert.equal(id('view-planner').hidden, false);
  assert.equal(attempts, 1);
  fail('reviewGoalFailed');
  await saving;
  assert.equal(get('status').textContent, messages.reviewGoalFailed[0]);
  assert.equal(get('current').textContent, '15');
  assert.equal(get('apply').disabled, false);
  await get('apply').click();
  assert.equal(get('status').textContent, messages.plannerChanged[0]);
  assert.ok(get('apply').hidden);
  await get('apply').click();
  assert.equal(attempts, 2);
  await get('preview').click();
  await get('apply').click();
  assert.equal(get('status').textContent, messages.plannerUnconfirmed[0]);
  assert.ok(get('data').hidden);
  await get('preview').click();
  await get('apply').click();
  assert.equal(get('current').textContent, '29');
});

test('review planner · editing and navigation discard delayed forecasts', async () => {
  let resolve;
  const { get, edit, id, document } = await open({ handlers: {
    review_goal_forecast: ({ minutes }) => minutes === 4
      ? new Promise(done => { resolve = done; }) : forecast(minutes),
  } });
  edit('4');
  const first = get('preview').click();
  edit('2');
  await get('preview').click();
  resolve(forecast(4));
  await first;
  assert.equal(get('suggested').textContent, '13');
  edit('4');
  const second = get('preview').click();
  await get('back').click();
  resolve(forecast(4));
  await second;
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(document.activeElement, id('lex-planner'));
  assert.equal(get('days').children.length, 0);
});
