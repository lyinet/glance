const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const week = [0, 1, 20, 24, 0, 15, 12];
function snapshot(goal = 15, counts = week, streak = 2, offset = 0) {
  const recent_reviews = counts.map((reviewed, i) => ({
    date: new Date(Date.UTC(2027, 0, 1 + offset + i - 6)).toISOString().slice(0, 10), reviewed,
  }));
  const reviewed = counts.reduce((a, b) => a + b, 0);
  return {
    total: 0, archived: 0, learning: 0, mastered: 0, due: 0,
    daily_goal: goal, current_streak: streak, recent_reviews,
    today: { added: 0, reviewed: counts.at(-1) },
    last_7: { added: 0, reviewed }, last_30: { added: 0, reviewed },
  };
}

const app = (read, save, ui_lang, extra = {}) => start('index', ui_lang ? { ui_lang } : {}, {
  lexicon_list: () => [], vocabulary_stats: read, echo_set_goal: save, ...extra,
});
const progress = (i, done, goal, streak) => messages.reviewStats[i]
  .replace('{done}', done).replace('{goal}', goal).replace('{streak}', streak);

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · statistics show UTC ratings, days at goal, and a separate study streak', async () => {
    let goal = 15;
    const saved = [];
    const { id, document, keydown } = await app(() => snapshot(goal), args => {
      saved.push(args.goal);
      goal = args.goal;
      return { daily_goal: goal, today_reviewed: 12, current_streak: 2 };
    }, i ? locale : undefined);
    await id('lex-stats-open').click();
    assert.equal(id('stats-empty').hidden, false, 'history remains visible after removing every word');
    assert.equal(id('stats-daily').hidden, false);
    assert.equal(id('stats-daily-title').textContent, messages.statsDaily[i]);
    assert.equal(id('stats-goal-progress').textContent, progress(i, 12, 15, 2));
    assert.equal(id('stats-goal-status').textContent, messages.reviewGoalLeft[i].replace('{left}', 3));
    assert.equal(id('stats-goal-week').textContent, messages.statsGoalWeek[i].replace('{count}', 3));
    const days = id('stats-goal-days');
    assert.equal(days.children.length, 7);
    for (const [index, row] of days.children.entries()) {
      const [time, track, count, status] = row.children;
      const n = week[index];
      assert.equal(time.getAttribute('datetime'), snapshot().recent_reviews[index].date);
      assert.equal(track.getAttribute('aria-hidden'), 'true');
      assert.equal(track.firstElementChild.style.width, Math.min(n, 15) / 15 * 100 + '%');
      assert.equal(count.textContent, String(n));
      assert.equal(status.textContent, messages[n >= 15 ? 'statsGoalMet' : 'statsGoalBelow'][i]);
      assert.equal(row.classList.contains('reached'), n >= 15);
    }
    assert.equal(days.firstElementChild.firstElementChild.textContent, i ? '12月26日' : 'Dec 26');
    assert.equal(days.lastElementChild.firstElementChild.textContent,
      messages.statsForecastToday[i].replace('{date}', i ? '1月1日' : 'Jan 1'));

    const edit = id('stats-goal-edit'), input = id('stats-goal-input');
    assert.equal(edit.textContent, messages.reviewGoalEdit[i]);
    edit.click();
    assert.equal(edit.getAttribute('aria-expanded'), 'true');
    assert.equal(input.value, '15');
    assert.equal(document.activeElement, input);
    for (const invalid of ['', '0', '4', '101', '5.5', '1e1', '-12']) {
      input.value = invalid;
      await id('stats-goal-save').click();
      assert.equal(input.getAttribute('aria-invalid'), 'true');
      assert.equal(id('stats-goal-error').textContent, messages.reviewGoalInvalid[i]);
    }
    assert.deepEqual(saved, []);
    input.value = '5';
    input.oninput();
    assert.equal(id('stats-goal-error').hidden, true);
    assert.equal(keydown('Enter'), true);
    await flush();
    assert.equal(document.activeElement, edit);
    assert.equal(keydown('Enter', { repeat: true }), true);
    assert.equal(edit.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(saved, [5]);
    assert.equal(id('stats-goal-progress').textContent, progress(i, 12, 5, 2));
    assert.equal(id('stats-goal-status').textContent, messages.reviewGoalMet[i]);
    assert.equal(id('stats-goal-week').textContent, messages.statsGoalWeek[i].replace('{count}', 4));
    assert.equal(days.children.length, 7);
    assert.equal(days.lastElementChild.children[2].textContent, '12');
    assert.equal(id('stats-last_7-reviewed').textContent, '72');

    edit.click();
    input.value = '100';
    keydown('Escape');
    assert.equal(id('view-stats').hidden, false);
    assert.equal(document.activeElement, edit);
    edit.click();
    assert.equal(input.value, '5');
    await id('stats-goal-save').click();
    assert.deepEqual(saved, [5], 'unchanged goal does not cause another write');
    edit.click();
    input.value = '100';
    await id('stats-goal-save').click();
    assert.deepEqual(saved, [5, 100]);
    assert.equal(id('stats-goal-week').textContent, messages.statsGoalWeek[i].replace('{count}', 0));
    await id('stats-back').click();
    await id('lex-stats-open').click();
    assert.equal(id('stats-goal-progress').textContent, progress(i, 12, 100, 2));
  });
}

test('a first-time empty book shows seven zeros and shares its goal with Echo in both directions', async () => {
  let goal = 15;
  const empty = () => snapshot(goal, Array(7).fill(0), 0);
  const echo = () => ({ daily_goal: goal, today_reviewed: 0, current_streak: 0, due_count: 0 });
  const { id, emit } = await app(empty, args => {
    goal = args.goal;
    return echo();
  }, undefined, { echo_round: () => ({ cards: [], progress: echo() }) });
  await id('lex-stats-open').click();
  assert.equal(id('stats-daily').hidden, false);
  assert.equal(id('stats-content').hidden, true);
  assert.equal(id('stats-goal-progress').textContent, 'Today 0/15 · 0-day streak');
  assert.equal(id('stats-goal-days').children.length, 7);
  assert.ok(id('stats-goal-days').children.every(row => row.children[2].textContent === '0'));
  id('stats-goal-edit').click();
  id('stats-goal-input').value = '20';
  await id('stats-goal-save').click();
  await emit('open-review');
  assert.equal(id('rv-stats').textContent, 'Today 0/20 · 0-day streak');
  id('rv-goal-edit').click();
  id('rv-goal-input').value = '30';
  await id('rv-goal-save').click();
  await id('lex-stats-open').click();
  assert.equal(id('stats-goal-progress').textContent, 'Today 0/30 · 0-day streak');
});

test('a failed save preserves the draft, retry is serialized and midnight reloads all seven dates', async () => {
  let finish, attempts = 0, reads = 0;
  const { id, document, keydown } = await app(() => {
    if (++reads === 1) return snapshot();
    return snapshot(20, [...week.slice(1), 0], 2, 1);
  }, () => {
    if (++attempts === 1) throw Error('disk');
    return new Promise(resolve => { finish = resolve; });
  });
  await id('lex-stats-open').click();
  id('stats-goal-edit').click();
  const input = id('stats-goal-input');
  input.value = '20';
  await id('stats-goal-save').click();
  assert.equal(id('stats-goal-error').textContent, messages.reviewGoalFailed[0]);
  assert.equal(id('stats-goal-progress').textContent, progress(0, 12, 15, 2));
  assert.equal(input.value, '20');
  assert.equal(document.activeElement, input);
  const retry = id('stats-goal-save').click();
  assert.equal(input.readOnly, true);
  assert.equal(id('stats-refresh').disabled, true);
  id('stats-goal-save').click();
  id('stats-refresh').click();
  keydown('Enter');
  keydown('Escape');
  assert.equal(id('stats-goal-editor').hidden, false);
  assert.equal(attempts, 2);
  assert.equal(reads, 1);
  finish({ daily_goal: 20, today_reviewed: 12, current_streak: 2 });
  await retry;
  assert.equal(id('stats-refresh').disabled, false);
  assert.equal(id('stats-goal-error').hidden, true);
  assert.equal(document.activeElement, id('stats-goal-edit'));
  assert.equal(id('stats-goal-progress').textContent, progress(0, 0, 20, 2));
  assert.equal(id('stats-goal-days').lastElementChild.firstElementChild.getAttribute('datetime'), '2027-01-02');
  assert.equal(id('stats-today-reviewed').textContent, '0');
});

test('a late goal reply cannot change a reopened page, clear its draft or steal focus', async () => {
  let reject, reads = 0;
  const { id, document } = await app(() => snapshot(++reads === 1 ? 15 : 25),
    () => new Promise((_, fail) => { reject = fail; }));
  await id('lex-stats-open').click();
  id('stats-goal-edit').click();
  id('stats-goal-input').value = '30';
  const pending = id('stats-goal-save').click();
  await id('stats-back').click();
  await id('lex-stats-open').click();
  id('stats-goal-edit').click();
  assert.equal(id('stats-goal-input').value, '25');
  id('stats-goal-input').value = '8';
  reject(Error('late'));
  await pending;
  assert.equal(id('stats-goal-error').hidden, true);
  assert.equal(id('stats-goal-input').value, '8');
  assert.equal(document.activeElement, id('stats-goal-input'));
  assert.equal(id('stats-goal-progress').textContent, progress(0, 12, 25, 2));
  assert.equal(reads, 2);
});

test('older or incomplete snapshots never show stale daily results or disrupt period totals', async () => {
  const base = snapshot();
  const days = base.recent_reviews;
  let data = base;
  const { id } = await app(() => data);
  await id('lex-stats-open').click();
  assert.equal(id('stats-goal-days').children.length, 7);
  for (const patch of [
    { daily_goal: undefined, recent_reviews: undefined, current_streak: undefined },
    { recent_reviews: days.slice(1) }, { recent_reviews: [null, ...days.slice(1)] },
    { recent_reviews: [days[1], ...days.slice(1)] }, { current_streak: -1 }, { daily_goal: 0 },
    { recent_reviews: [{ ...days[0], reviewed: -1 }, ...days.slice(1)] },
    { today: { added: 0, reviewed: 13 } },
  ]) {
    data = { ...base, ...patch };
    await id('stats-refresh').click();
    assert.equal(id('stats-daily').hidden, true);
    assert.equal(id('stats-goal-days').children.length, 0);
    assert.equal(id('stats-error').hidden, true);
    assert.equal(id('stats-last_7-reviewed').textContent, '72');
  }
});

test('UTC rollover refreshes the open page, protects a draft and cancels timers on exit', async () => {
  const timers = new Set();
  const browser = {
    setTimeout(run, delay) {
      const job = { run, delay };
      timers.add(job);
      return job;
    },
    clearTimeout(job) { timers.delete(job); },
  };
  let reads = 0, now = Date.UTC(2027, 0, 1, 23, 59, 59);
  const results = [
    snapshot(),
    snapshot(15, [...week.slice(1), 0], 2, 1),
    snapshot(15, [...week.slice(2), 0, 0], 0, 2),
  ];
  const { window, id, keydown } = await start('index', {}, {
    vocabulary_stats: () => results[reads++], lexicon_list: () => [],
  }, undefined, undefined, browser);
  window.Date = class extends Date { static now() { return now; } };
  await id('lex-stats-open').click();
  const first = [...timers].at(-1);
  assert.equal(first.delay, 1000);
  now += 1000;
  await first.run();
  assert.equal(reads, 2);
  assert.equal(id('stats-goal-progress').textContent, progress(0, 0, 15, 2));
  const second = [...timers].at(-1);
  assert.equal(second.delay, 86400000);
  id('stats-goal-edit').click();
  id('stats-goal-input').value = '35';
  assert.equal(timers.has(second), false);
  now += 86400000;
  await second.run();
  assert.equal(reads, 2);
  assert.equal(id('stats-goal-input').value, '35');
  keydown('Escape');
  const overdue = [...timers].at(-1);
  assert.equal(overdue.delay, 0);
  await overdue.run();
  assert.equal(id('stats-goal-progress').textContent, progress(0, 0, 15, 0));
  const last = [...timers].at(-1);
  await id('stats-back').click();
  assert.equal(timers.has(last), false);
  await last.run();
  assert.equal(reads, 3);
});

test('a successful write followed by a failed read offers a refresh without replaying the write', async () => {
  let writes = 0, reads = 0;
  const { id, document } = await app(() => {
    if (++reads === 2) throw Error('read failure');
    return snapshot(writes ? 20 : 15);
  }, () => { writes++; return { daily_goal: 20 }; });
  await id('lex-stats-open').click();
  id('stats-goal-edit').click();
  id('stats-goal-input').value = '20';
  await id('stats-goal-save').click();
  assert.equal(id('stats-error').hidden, false);
  assert.equal(id('stats-daily').hidden, true);
  assert.equal(document.activeElement, id('stats-refresh'));
  await id('stats-refresh').click();
  assert.equal(id('stats-goal-progress').textContent, progress(0, 12, 20, 2));
  assert.equal(writes, 1);
});
