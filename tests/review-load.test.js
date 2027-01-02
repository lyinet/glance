// Synthetic UTC schedules only. Exercise both surfaces through the real UI scripts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const now = Date.UTC(2026, 11, 31, 23, 59, 59);
const date = i => new Date(now + 86_400_000 * i).toISOString().slice(0, 10);
const format = (key, i, args) => messages[key][i].replace(/\{(\w+)\}/g, (_, k) => args[k]);
const advice = { new_limit: 1, review_limit: 4 };
const original = { new_limit: 0, review_limit: 7 };
const plan = limits => ({ tag: 'water', ...limits, new_done: 1, review_done: 2 });
function data(counts = { 0: 5, 4: 6, 13: 9 }) {
  const forecast = Array.from({ length: 14 }, (_, i) => ({ date: date(i), due: counts[i] || 0 }));
  const total = forecast.reduce((n, day) => n + day.due, 0);
  const water = { active: Math.min(5, total), due: 0, mastered: 0, archived: 0, reviews: 0, correct: 0 };
  return {
    total, due: 0, learning: total, archived: 0, mastered: 0, daily_goal: 5, forecast,
    tags: total ? { water } : {}, tag_plans: total ? [plan(original)] : [],
    workload: {
      overloaded: forecast.flatMap(({ due }, i) => due > 5 ? [i] : []),
      suggested: total ? { new_limit: Math.ceil(total / 14), review_limit: 5 - Math.ceil(total / 14) } : null,
      by_tag: total ? { water: advice } : {},
    },
  };
}
const app = (ui_lang, handlers = {}, clock = () => now) => start('index', { ui_lang }, {
  lexicon_list: () => [], vocabulary_stats: () => data(), review_workload: () => data(),
  tag_plans: () => [plan(original)], ...handlers,
}, undefined, undefined, { Date: class extends Date { static now() { return clock(); } } });

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((lang || 'default English') + ' · 14-day curve, overload and one-click tag limits on current plan', async () => {
    const writes = [];
    let saved = false;
    const { id, locale, document } = await app(lang, {
      apply_load_suggestion: input => {
        writes.push(structuredClone(input));
        saved = true;
        return [plan(input.limits)];
      },
      tag_plans: () => [plan(saved ? advice : original)],
    });
    assert.equal(locale(), lang || 'en');
    for (const view of ['home', 'stats']) {
      if (view === 'stats') await id('home-plan-manage').click();
      const node = part => id(view + '-load-' + part);
      assert.equal(id(view + '-load').hidden, false);
      assert.equal(node('title').textContent, messages.loadTitle[i]);
      assert.equal(node('plot').hidden, false);
      const points = node('curve').getAttribute('points').split(' ');
      assert.equal(points.length, 14);
      assert.ok(points.every(p => p.split(',').every(n => Number.isFinite(Number(n)))));
      assert.equal(Number(points[0].split(',')[1]), Number(node('goal').getAttribute('y1')));
      const days = node('days').children;
      assert.equal(days.length, 14);
      for (const [n, row] of days.entries()) {
        assert.equal(row.lastElementChild.getAttribute('datetime'), date(n));
        assert.equal(row.classList.contains('over'), n === 4 || n === 13);
      }
      assert.equal(days[13].getAttribute('aria-label'), format('loadDayOver', i, { date: date(13), due: 9 }));
      assert.equal(node('summary').textContent, format('loadOver', i, { count: 2, goal: 5, date: date(13), peak: 9 }));
      assert.equal(node('advice').textContent, format('loadAdvice', i, data().workload.suggested));
    }
    assert.equal(id('load-tag-advice').textContent, format('loadTagAdvice', i, { tag: 'water', ...advice }));
    assert.equal(id('load-apply').textContent, messages.loadApply[i]);
    assert.equal(id('load-apply').disabled, false);
    await id('load-apply').click();
    assert.deepEqual(writes, [{ tag: 'water', date: date(0), limits: advice, previous: original }]);
    assert.equal(id('plan-status').textContent, messages.planSaved[i]);
    assert.equal(id('plan-new').value, '1');
    assert.equal(id('plan-review').value, '4');
    assert.equal(document.activeElement, id('plan-tag'));
    assert.equal(id('load-apply').hidden, true);
    assert.equal(id('load-tag-advice').textContent, format('loadAlreadyApplied', i, { tag: 'water', ...advice }));
    await id('load-apply').onclick();
    assert.equal(writes.length, 1);
    await id('stats-back').click();
    await id('btn-book').click();
    await flush();
    assert.ok(id('home-plan-list').textContent.includes(format('planReviewProgress', i, { done: 2, limit: 4 })));
  });

  test((lang || 'en') + ' · empty book, no due words, stale workload and retry give explicit feedback', async () => {
    let snapshot = data({});
    const { id } = await app(lang, {
      review_workload: () => snapshot, vocabulary_stats: () => snapshot, tag_plans: () => [],
    });
    assert.equal(id('home-load-summary').textContent, messages.loadNoWords[i]);
    await id('home-plan-manage').click();
    assert.equal(id('stats-load-summary').textContent, messages.loadNoWords[i]);
    assert.equal(id('plan-editor').hidden, true);
    snapshot = { ...snapshot, total: 1, tags: data().tags };
    await id('stats-refresh').click();
    assert.equal(id('stats-load-summary').textContent, messages.loadEmpty[i]);
    assert.equal(id('load-tag-advice').textContent, messages.loadTagEmpty[i]);
    assert.equal(id('load-apply').disabled, true);
    snapshot = data();
    snapshot.forecast[13].date = date(14);
    await id('stats-refresh').click();
    assert.equal(id('stats-load-summary').textContent, messages.loadUnavailable[i]);
    assert.equal(id('stats-load-plot').hidden, true);
    assert.equal(id('load-apply').disabled, true);
    snapshot = data({ 1: 5 });
    await id('stats-refresh').click();
    assert.equal(id('stats-load-summary').textContent, format('loadWithin', i, { goal: 5, date: date(1), peak: 5 }));
    assert.equal(id('stats-load-summary').classList.contains('warning'), false);
    assert.equal(id('load-apply').disabled, false);
  });
}

test('applying a new plan locks double clicks, keeps the draft on failure and rejects midnight rollover', async () => {
  let time = now, reject, writes = 0;
  const { id } = await app('en', {
    vocabulary_stats: () => ({ ...data(), tag_plans: [] }),
    apply_load_suggestion: input => {
      writes++;
      assert.equal(input.previous, null);
      return new Promise((_, fail) => { reject = fail; });
    },
  }, () => time);
  await id('lex-stats-open').click();
  id('plan-new').value = '9';
  id('plan-new').oninput();
  const write = id('load-apply').click();
  await id('load-apply').onclick();
  assert.equal(writes, 1);
  assert.ok(id('plan-tag').disabled && id('plan-save').disabled);
  reject('planSaveFailed');
  await write;
  assert.equal(id('plan-new').value, '9');
  assert.equal(id('plan-status').textContent, messages.planSaveFailed[0]);
  const retry = id('load-apply').click();
  reject('loadChanged');
  await retry;
  assert.equal(id('plan-status').textContent, messages.loadChanged[0]);
  assert.equal(id('load-apply').disabled, true);
  await id('stats-refresh').click();
  time += 1000;
  await id('load-apply').click();
  assert.equal(writes, 2);
  assert.equal(id('plan-status').textContent, messages.loadChanged[0]);
});

test('switching tags recomputes advice and late home reads cannot replace refreshed counts', async () => {
  let resolve, reads = 0;
  const stats = data();
  stats.tags.travel = stats.tags.water;
  stats.workload.by_tag.travel = { new_limit: 0, review_limit: 5 };
  const { id, window } = await app('en', {
    review_workload: () => {
      if (++reads === 1) throw new Error();
      if (reads === 2) return new Promise(done => { resolve = done; });
      return data();
    },
    vocabulary_stats: () => stats,
  });
  assert.equal(id('home-load-refresh').hidden, false);
  const pending = id('home-load-refresh').click();
  await flush();
  window.dispatchEvent({ type: 'focus' });
  await flush();
  resolve(data({}));
  await pending;
  assert.equal(id('home-load-days').children.length, 14);
  await id('home-plan-manage').click();
  assert.equal(id('load-tag-advice').textContent, format('loadTagAdvice', 0, { tag: 'travel', new_limit: 0, review_limit: 5 }));
  id('plan-tag').value = 'water';
  id('plan-tag').onchange();
  assert.equal(id('load-tag-advice').textContent, format('loadTagAdvice', 0, { tag: 'water', ...advice }));
});
