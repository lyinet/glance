const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

// The local day ending at this midnight lasted 23 hours.
process.env.TZ = 'America/Denver';
const midnight = Date.UTC(2026, 2, 9, 6) / 1000;
const yesterday = Date.UTC(2026, 2, 8, 7) / 1000;
const now = midnight + 600;
const past = [['synthetic', yesterday]];

function plan(rows, as_of = now) {
  return {
    as_of, next_due: rows.find(([, due]) => due > as_of)?.[1] ?? null,
    items: rows.map(([word, due]) => ({ word, due })),
    round: { cards: [{ gloss: 'unrelated card', sightings: ['private example'] }] },
  };
}

function stats(at, due = 1, total = 50) {
  return {
    total, due, mastered: 0, learning: total - due, archived: 0, tags: {},
    forecast: Array.from({ length: 7 }, (_, i) => ({
      date: new Date((at + i * 86400) * 1000).toISOString().slice(0, 10), due: i ? 0 : due,
    })),
  };
}

async function open({ ui_lang, clock = { now }, rows = past, browser, ...handlers } = {}) {
  const reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats: () => stats(clock.now, rows.filter(([, due]) => due <= clock.now).length),
    echo_today: () => plan(rows, clock.now),
    review_queue_meanings(args) {
      reads.push(structuredClone(args));
      return args.words.map((_, i) => 'meaning ' + i);
    },
    copy: args => writes.push(structuredClone(args)),
    ...handlers,
  }, undefined, undefined, { ...browser, Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return { ...app, button: app.id('stats-overdue-copy'), status: app.id('stats-overdue-copy-status'), reads, writes };
}

const headers = ['| Word | Meaning | Days overdue |', '| 词条 | 释义 | 逾期天数 |', '| 詞條 | 釋義 | 逾期天數 |'];
for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  const locale = ui_lang || 'default English';
  test(locale + ' · copy all pages oldest first and retain queue order within each local date', async () => {
    const extra = Array.from({ length: 31 }, (_, j) => ['word' + j, yesterday + j]);
    const rows = [['early today', midnight + 1], ['late', midnight - 1], ['early', yesterday],
      ...extra, ['oldest', yesterday - 1], ['midnight', midnight], ['later today', now + 10]];
    let plans = 0;
    const { id, button, status, keydown, reads, writes } = await open({
      ui_lang, rows, echo_today() { plans++; return plan(rows); },
    });
    assert.equal(plans, 0);
    assert.equal(id('stats-overdue').hidden, false);
    assert.equal(id('stats-overdue-title').textContent, messages.statsOverdue[i]);
    assert.equal(button.textContent, messages.statsCopyMarkdown[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-overdue-copy stats-overdue-title');
    assert.equal(button.getAttribute('aria-describedby'), status.id);
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.textContent, messages.statsOverdueHint[i]);
    assert.equal(button.disabled, false);
    assert.equal(id('stats-copy-markdown').disabled, true);
    button.focus();
    keydown('Enter');
    await flush();
    assert.equal(plans, 1);
    assert.deepEqual(reads, [{
      words: rows.map(row => row[0]), due: rows.map(row => row[1]), asOf: now, tag: null,
    }]);
    assert.deepEqual(writes, [{ text: [
      '# ' + messages.statsOverdue[i] + ' · 2026-03-09', '', headers[i], '| --- | --- | --- |',
      '| oldest | meaning 34 | 2 |', '| late | meaning 1 | 1 |', '| early | meaning 2 | 1 |',
      ...extra.map(([word], j) => '| ' + word + ' | meaning ' + (j + 3) + ' | 1 |'), '',
    ].join('\n') }]);
    assert.equal(status.textContent, messages.statsOverdueCopied[i]);
    assert.equal(button.disabled, false);
  });

  test(locale + ' · empty book, zero due, and today-only queues never fetch answers or touch the clipboard', async () => {
    let data = stats(now, 0, 0), plans = 0;
    const { id, button, status, reads, writes } = await open({
      ui_lang, vocabulary_stats: () => data,
      echo_today() { plans++; return plan([['midnight', midnight], ['earlier', midnight + 3]]); },
    });
    for (const total of [0, 20]) {
      data = stats(now, 0, total);
      await id('stats-refresh').click();
      assert.equal(id('stats-overdue').hidden, false);
      assert.ok(button.disabled);
      await button.onclick();
      assert.equal(status.textContent, messages.overdueReviewEmpty[i]);
    }
    assert.equal(plans, 0);
    data = stats(now, 2);
    await id('stats-refresh').click();
    await button.click();
    assert.equal(plans, 1);
    assert.equal(status.textContent, messages.overdueReviewEmpty[i]);
    assert.ok(button.disabled);
    assert.ok(!status.classList.contains('error'));
    assert.equal(reads.length + writes.length, 0);
  });
}

test('a 25-hour yesterday counts as one day and user text cannot add Markdown rows or cells', async () => {
  const clock = { now: Date.UTC(2026, 10, 2, 7, 1) / 1000 };
  const rows = [['a|*b', Date.UTC(2026, 10, 1, 6) / 1000], ['blank', clock.now - 120]];
  const { button, writes } = await open({ clock, rows, review_queue_meanings: () => ['a\n| <b> & **x**', ''] });
  await button.click();
  assert.deepEqual(writes[0].text.split('\n').slice(4), [
    '| a\\|\\*b | a \\| &lt;b&gt; &amp; \\*\\*x\\*\\* | 1 |', '| blank |  | 1 |', '',
  ]);
});

test('stale or incomplete snapshots and failed verification cannot produce a partial export', async () => {
  let queue, answers;
  const { id, button, status, writes } = await open({
    echo_today: () => queue,
    review_queue_meanings() {
      if (!answers) throw Error('synthetic reschedule');
      return answers;
    },
  });
  for (queue of [null, {}, { as_of: now, items: [null] }, plan(past, yesterday), plan(past, now + 1), plan([['invalid', -1]]),
    plan([['', yesterday]]), plan([['future', now + 86400]]), plan(past)]) {
    await id('stats-refresh').click();
    await button.click();
    assert.equal(status.textContent, messages.queueCopyStale[0]);
    assert.ok(button.disabled);
    assert.ok(status.classList.contains('error'));
  }
  queue = plan(past);
  for (answers of [[], [42], ['one', 'extra']]) {
    await id('stats-refresh').click();
    await button.click();
    assert.equal(status.textContent, messages.queueCopyStale[0]);
    assert.ok(button.disabled);
  }
  assert.equal(writes.length, 0);
});

test('the export lock spans both reads and the clipboard, with localized feedback and retry after failure', async () => {
  const config = Promise.withResolvers(), lookup = Promise.withResolvers(), clipboard = Promise.withResolvers();
  const writes = [];
  const { id, button, status } = await open({
    get_config: () => config.promise, review_queue_meanings: () => lookup.promise,
    copy({ text }) { writes.push(text); if (writes.length === 1) return clipboard.promise; },
  });
  const pending = button.click();
  await flush();
  assert.ok(button.disabled && id('stats-forecast-copy').disabled);
  assert.equal(status.textContent, messages.statsOverdueCopying[0]);
  await button.onclick();
  await id('stats-forecast-copy').onclick();
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.statsOverdueCopying[2]);
  lookup.resolve(['answer']);
  await flush();
  assert.equal(writes.length, 1);
  assert.ok(writes[0].includes(headers[2]));
  assert.ok(button.disabled);
  clipboard.reject(Error('synthetic failure'));
  await pending;
  assert.equal(status.textContent, messages.copyFailed[2]);
  assert.ok(status.classList.contains('error'));
  assert.equal(id('stats-forecast-copy').disabled, false);
  await button.click();
  assert.equal(writes.length, 2);
  assert.equal(status.textContent, messages.statsOverdueCopied[2]);
  assert.ok(!status.classList.contains('error'));
});

test('refresh or leaving stats invalidates an outstanding queue or meaning lookup', async () => {
  for (const during of ['echo_today', 'review_queue_meanings']) {
    const wait = Promise.withResolvers();
    const { id, button, reads, writes } = await open({ [during]: () => wait.promise });
    const pending = button.click();
    await flush();
    await id(during === 'echo_today' ? 'stats-refresh' : 'stats-back').click();
    wait.resolve(during === 'echo_today' ? plan(past) : ['late answer']);
    await pending;
    assert.equal(reads.length + writes.length, 0);
  }
});

test('local midnight during lookup or clipboard delivery refreshes without replaying the write', async () => {
  for (const during of ['review_queue_meanings', 'copy']) {
    const clock = { now: midnight - 1 }, wait = Promise.withResolvers();
    let calls = 0, snapshots = 0;
    const { button, status, writes } = await open({
      clock, rows: [['past', yesterday - 1]], vocabulary_stats() { snapshots++; return stats(clock.now); },
      [during]() { calls++; return wait.promise; },
    });
    const pending = button.click();
    await flush();
    assert.equal(calls, 1);
    clock.now = midnight;
    wait.resolve(['answer']);
    await pending;
    assert.equal(calls, 1);
    assert.equal(writes.length, 0);
    assert.equal(snapshots, 2);
    assert.equal(status.textContent, messages.statsOverdueHint[0]);
    assert.equal(button.disabled, false);
  }
});

test('local rollover reopens a today-only queue independently of the UTC report timer', async () => {
  const clock = { now: midnight - 1 }, timers = new Set();
  let snapshots = 0;
  const { id, button, status, writes } = await open({
    clock, vocabulary_stats() { snapshots++; return stats(clock.now); },
    browser: {
      setTimeout(run, delay) { const job = { run, delay }; timers.add(job); return job; },
      clearTimeout(job) { timers.delete(job); },
    },
  });
  const local = [...timers].find(job => job.delay === 1000);
  const utc = [...timers].find(job => job.delay === 18 * 3600000 + 1000);
  assert.ok(local && utc);
  await button.click();
  assert.ok(button.disabled);
  assert.equal(status.textContent, messages.overdueReviewEmpty[0]);
  clock.now = midnight;
  await local.run();
  assert.equal(snapshots, 1);
  assert.equal(button.disabled, false);
  assert.ok(timers.has(utc));
  await button.click();
  assert.equal(writes.length, 1);
  assert.ok(writes[0].text.endsWith('| synthetic | meaning 0 | 1 |\n'));
  await id('stats-back').click();
  assert.ok(!timers.has(local) && !timers.has(utc));
});

test('a delayed midnight timer cannot replace a new-day copy result or re-enable a stale queue', async () => {
  for (const stale of [false, true]) {
    const clock = { now: midnight - 1 };
    let rollover;
    const { button, status, writes } = await open({
      clock,
      browser: {
        setTimeout(run, delay) {
          if (delay === 1000) rollover = run;
          return 1;
        },
      },
      review_queue_meanings: () => stale ? [] : ['answer'],
    });
    assert.equal(typeof rollover, 'function');
    // Wake from sleep and copy before the old timer gets a chance to run.
    clock.now = midnight;
    await button.click();
    const expected = stale ? messages.queueCopyStale[0] : messages.statsOverdueCopied[0];
    assert.equal(status.textContent, expected);
    await rollover();
    assert.equal(status.textContent, expected);
    assert.equal(button.disabled, stale);
    assert.equal(writes.length, stale ? 0 : 1);
  }
});

test('a new UTC day or next due time during lookup blocks the pending write', async () => {
  const utc = Date.UTC(2026, 2, 10) / 1000;
  for (const boundary of [now + 2, utc]) {
    const clock = { now }, wait = Promise.withResolvers();
    const { button, status, writes } = await open({
      clock, rows: boundary === utc ? past : [...past, ['future', boundary]],
      review_queue_meanings: () => wait.promise,
    });
    const pending = button.click();
    await flush();
    clock.now = boundary;
    wait.resolve(boundary === utc ? ['answer'] : ['answer', 'later']);
    await pending;
    assert.equal(writes.length, 0);
    assert.equal(status.textContent, boundary === utc ? messages.statsOverdueHint[0] : messages.queueCopyStale[0]);
  }
});

test('an old clipboard reply cannot unlock a newer export after refresh', async () => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  let calls = 0;
  const { id, button, status } = await open({ copy: () => ++calls === 1 ? first.promise : second.promise });
  const old = button.click();
  await flush();
  await id('stats-refresh').click();
  const fresh = button.click();
  await flush();
  first.reject(Error('synthetic old failure'));
  await old;
  assert.ok(button.disabled);
  assert.equal(status.textContent, messages.statsOverdueCopying[0]);
  second.resolve();
  await fresh;
  assert.equal(status.textContent, messages.statsOverdueCopied[0]);
  assert.equal(calls, 2);
});

test('east of UTC the heading and calendar-day gaps follow the local new year', async t => {
  process.env.TZ = 'Asia/Kathmandu';
  t.after(() => { process.env.TZ = 'America/Denver'; });
  // Both sides of local midnight are still December 31 in UTC.
  const start = Date.UTC(2026, 11, 31, 18, 15) / 1000;
  const clock = { now: start + 1 };
  const rows = [['new year', start], ['old year', start - 1], ['older', start - 86401]];
  const { button, writes } = await open({ clock, rows });
  await button.click();
  assert.equal(writes[0].text, [
    '# ' + messages.statsOverdue[0] + ' · 2027-01-01', '', headers[0], '| --- | --- | --- |',
    '| older | meaning 2 | 2 |', '| old year | meaning 1 | 1 |', '',
  ].join('\n'));
});
