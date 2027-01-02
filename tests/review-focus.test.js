const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { createClock, countdown } = require('../ui/lib/review-focus.js');

const progress = (done = 13) => ({ daily_goal: 15, today_reviewed: done, current_streak: 1 });
function plan(words = ['lake', 'pond'], carried = 0) {
  const as_of = Math.floor(Date.now() / 1000);
  const cards = words.map(word => ({
    word, gloss: 'water', definition: '', sightings: [], encounters: 1, added: 1,
    preview: { again: 1, hard: 2, good: 3, easy: 5 },
  }));
  return { as_of, carried, round: { cards, progress: progress() } };
}
function queue(batch) {
  const items = batch.round.cards.map(({ word }) => ({ word, due: 1, interval_days: 1 }));
  return { ...batch, items, ready_count: items.length, next_due: null };
}
async function open({ ui_lang, batch = plan(), handlers = {} } = {}) {
  let now = 0, seq = 0;
  const jobs = new Map(), calls = [], ratings = [];
  const page = await start('index', { ui_lang }, {
    echo_today: () => queue(batch),
    echo_focus_session: ({ start }) => { calls.push(start); return batch; },
    echo_review_grade: args => {
      ratings.push(args);
      return { ...progress(13 + ratings.length), undo_id: String(ratings.length) };
    },
    echo_undo_grade: () => progress(14),
    lexicon_list: () => [],
    ...handlers,
  }, undefined, undefined, {
    performance: { now: () => now },
    setTimeout(fn, ms) { jobs.set(++seq, { fn, at: now + ms }); return seq; },
    clearTimeout(id) { jobs.delete(id); },
  });
  function advance(ms, fire = true) {
    now += ms;
    if (!fire) return;
    for (const [id, job] of [...jobs]) {
      if (job.at <= now && jobs.delete(id)) job.fn();
    }
  }
  await page.id('lex-today').click();
  assert.equal(page.id('queue-focus').hidden, false);
  assert.equal(page.id('queue-focus').disabled, false);
  await page.id('queue-focus').click();
  const grade = index => page.document.querySelectorAll('.rv-grade')[index].click();
  return { ...page, calls, ratings, advance, grade };
}

test('focus clock caps a delayed tick at one work interval and waits for resume', () => {
  const step = createClock([5, 1], 1000);
  assert.equal(countdown(step('tick', 1001).remaining), '05:00');
  assert.equal(step('pause', 2000).remaining, 299000);
  assert.equal(step('tick', 9000).active, 1000);
  step('resume', 10000);
  assert.deepEqual(step('tick', 309000), { phase: 'break', remaining: 60000, active: 300000, breaks: 1 });
  assert.equal(step('resume', 309001).remaining, 300000);
  assert.deepEqual(step('tick', 999999), { phase: 'ready', remaining: 0, active: 600000, breaks: 2 });
  assert.equal(step('finish', 1000000).active, 600000);
  assert.equal(step('resume', 2000000).phase, 'finished');
});

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((ui_lang || 'default English') + ' · focus session pauses a revealed card, rests and counts only saved ratings', async () => {
    const { id, locale, document, ratings, advance, calls, grade, keydown } = await open({ ui_lang });
    assert.equal(locale(), ui_lang || 'en');
    assert.equal(id('rv-title').textContent, messages.focusTitle[i]);
    assert.equal(id('focus-start').textContent, messages.focusStart[i]);
    assert.equal(id('focus-plan').textContent, messages.focusPlan[i].replace('{count}', 2).replace('{carried}', 0));
    assert.deepEqual(calls, [false]);
    await id('focus-start').click();
    assert.deepEqual(calls, [false, true]);
    assert.equal(id('focus-preview').hidden, true);
    assert.equal(id('focus-time').textContent, '10:00');
    id('rv-show').click();
    advance(5000);
    id('focus-toggle').click();
    assert.equal(id('focus-phase').textContent, messages.focusPaused[i]);
    assert.equal(id('rv-card').hidden, true);
    advance(60000);
    keydown('1');
    await grade(2);
    assert.equal(ratings.length, 0);
    id('focus-toggle').click();
    assert.equal(id('focus-time').textContent, '09:55');
    assert.equal(document.activeElement, id('rv-answer'));
    advance(595000, false);
    keydown('3'); // the webview woke before its timer callback
    assert.equal(ratings.length, 0);
    assert.equal(id('focus-phase').textContent, messages.focusRest[i]);
    assert.equal(id('focus-time').textContent, '02:00');
    assert.equal(id('focus-toggle').textContent, messages.focusSkip[i]);
    advance(121000);
    assert.equal(id('focus-phase').textContent, messages.focusReady[i]);
    id('focus-toggle').click();
    assert.equal(id('rv-word').textContent, 'lake');
    await grade(0);
    id('rv-show').click();
    advance(3000);
    await grade(2);
    assert.deepEqual(ratings.map(x => [x.word, x.grade]), [['lake', 'again'], ['pond', 'good']]);
    assert.equal(id('rv-done').children[1].textContent, messages.focusComplete[i]);
    assert.equal(id('rv-receipt-duration').textContent, messages.reviewReceiptMinutes[i].replace('{minutes}', 10).replace('{seconds}', 3));
    assert.equal(id('rv-receipt-completed').textContent, '2');
    assert.equal(id('rv-receipt-correct-rate').textContent, '50%');
    assert.equal(id('focus-clock').hidden, true);
    assert.equal(id('rv-goal-meter').value, 15);
    await id('rv-undo').click();
    assert.equal(id('rv-receipt').hidden, true);
    assert.equal(id('focus-clock').hidden, false);
    assert.equal(id('rv-goal-meter').value, 14);
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'pond');
    keydown('Escape');
    assert.equal(id('rv-done').firstElementChild.textContent, '1 / 2');
    assert.equal(id('rv-done').children[1].textContent, messages.focusEnded[i]);
    assert.equal(id('rv-receipt').hidden, true);
    assert.equal(id('rv-more').hidden, false);
  });
}

test('focus session empty, capped, extra practice and eligibility changing after preview', async () => {
  const capped = plan([]);
  capped.round.plan = { eligible: 0, blocked_new: 'water' };
  const extra = plan(['pond'], 1);
  extra.round.progress = progress(15);
  const batches = [plan([]), capped, extra, plan([])];
  const { id, document } = await open({ batch: plan([]), handlers: {
    echo_focus_session: () => batches.shift(),
  } });
  assert.equal(id('focus-start').disabled, true);
  assert.equal(id('focus-plan').textContent, messages.nothingDue[0]);
  assert.equal(document.activeElement, id('rv-refresh'));
  await id('focus-start').click();
  await id('rv-refresh').click();
  assert.equal(id('focus-plan').textContent, messages.planNoneLeft[0]);
  assert.match(id('rv-plan-note').textContent, /water/);
  await id('rv-refresh').click();
  assert.ok(id('focus-goal').textContent.includes(messages.focusExtra[0]));
  assert.equal(id('focus-plan').textContent, messages.focusPlan[0].replace('{count}', 1).replace('{carried}', 1));
  await id('focus-start').click();
  assert.equal(id('focus-plan').textContent, messages.nothingDue[0]);
  assert.equal(id('focus-clock').hidden, true);
  assert.equal(id('rv-card').hidden, true);
});

test('focus End waits for an in-flight grade and opens a fresh continuation without replay', async () => {
  let save, saved = false, writes = 0;
  const { id, grade, advance } = await open({ handlers: {
    echo_focus_session: () => saved ? plan(['pond'], 1) : plan(),
    echo_review_grade: () => { writes++; return new Promise(resolve => { save = resolve; }); },
  } });
  id('focus-preset').click();
  id('focus-preset').click();
  await id('focus-start').click();
  assert.equal(id('focus-time').textContent, '05:00');
  id('rv-show').click();
  const pending = grade(2);
  id('rv-quit').click();
  await grade(3);
  assert.equal(id('rv-done').hidden, true);
  saved = true;
  save(progress(14));
  await pending;
  assert.equal(writes, 1);
  assert.equal(id('rv-done').firstElementChild.textContent, '1 / 2');
  assert.match(id('rv-done').children[2].textContent, /1 carried over/);
  assert.equal(id('rv-receipt').hidden, true);
  await id('rv-more').click();
  assert.match(id('focus-plan').textContent, /1 carried over/);
  await id('focus-start').click();
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'pond');
  advance(300000);
  assert.equal(id('rv-card').hidden, true);
  id('rv-quit').click();
  assert.equal(id('rv-done').firstElementChild.textContent, '0 / 1');
  await id('rv-queue').click();
  advance(900000);
  assert.equal(id('rv-today').hidden, false);
  assert.equal(id('focus-clock').hidden, true);
  assert.equal(id('rv-goal-edit').hidden, false);
});

test('focus start failure retries preview, failed grade stays put and stale grade requires a fresh plan', async () => {
  let starts = 0, attempts = 0;
  const { id, grade } = await open({ handlers: {
    echo_focus_session: ({ start }) => {
      if (start && !starts++) throw 'focusSaveFailed';
      return attempts > 1 ? plan([]) : plan();
    },
    echo_review_grade: () => { throw ++attempts === 1 ? 'reviewSaveFailed' : 'reviewChanged'; },
  } });
  await id('focus-start').click();
  assert.equal(id('rv-status').textContent, messages.focusSaveFailed[0]);
  await id('rv-reload').click();
  await id('focus-start').click();
  id('rv-show').click();
  await grade(2);
  assert.equal(id('rv-status').textContent, messages.reviewSaveFailed[0]);
  assert.equal(id('rv-word').textContent, 'lake');
  await grade(2);
  assert.equal(id('rv-status').textContent, messages.reviewChanged[0]);
  id('rv-quit').click();
  assert.equal(id('rv-more').disabled, false);
  assert.equal(id('rv-queue').disabled, false);
  await id('rv-reload').click();
  assert.equal(id('focus-plan').textContent, messages.nothingDue[0]);
  assert.equal(attempts, 2);
});

test('focus late start cannot replace a different review or leave a timer behind', async () => {
  let finish;
  const { id, emit, advance } = await open({ handlers: {
    echo_focus_session: ({ start }) => start ? new Promise(resolve => { finish = resolve; }) : plan(),
    echo_round: () => plan(['river']).round,
  } });
  const pending = id('focus-start').click();
  await emit('open-review');
  finish(plan());
  await pending;
  await flush();
  advance(601000);
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'river');
  assert.equal(id('focus-clock').hidden, true);
  assert.equal(id('rv-goal-edit').hidden, false);
});

test('focus undo from a summary keeps time already worked and excludes time spent on the summary', async () => {
  const { id, grade, advance, window } = await open({ batch: plan(['lake']) });
  await id('focus-start').click();
  advance(590000);
  id('rv-show').click();
  await grade(2);
  advance(900000);
  await id('rv-undo').click();
  assert.equal(id('focus-time').textContent, '00:10');
  assert.equal(id('rv-progress').textContent, '1 / 1');
  window.applyLanguage('zh-TW');
  assert.equal(id('focus-phase').textContent, messages.focusRunning[2]);
  advance(10000);
  assert.equal(id('focus-phase').textContent, messages.focusRest[2]);
  assert.equal(id('rv-card').hidden, true);
  window.applyLanguage('zh-CN');
  assert.equal(id('focus-time').textContent, '02:00');
  id('focus-toggle').click();
  id('rv-show').click();
  await grade(2);
  assert.equal(id('rv-receipt-duration').textContent, messages.reviewReceiptMinutes[1].replace('{minutes}', 10).replace('{seconds}', 0));
});

test('focus break stays in force when a rating finishes after the timer fires', async () => {
  let save;
  const { id, grade, advance, document } = await open({ handlers: {
    echo_review_grade: () => new Promise(resolve => { save = resolve; }),
  } });
  await id('focus-start').click();
  id('rv-show').click();
  const pending = grade(2);
  advance(600000);
  save({ ...progress(14), undo_id: '1' });
  await pending;
  assert.equal(id('rv-card').hidden, true);
  assert.equal(id('rv-undo').disabled, true);
  assert.equal(document.activeElement, id('focus-toggle'));
  assert.equal(id('focus-phase').textContent, messages.focusRest[0]);
  id('focus-toggle').click();
  assert.equal(id('rv-undo').disabled, false);
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'pond');
});
