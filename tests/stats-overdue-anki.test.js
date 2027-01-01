const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

process.env.TZ = 'America/Denver';
// Local midnight follows a 23-hour day and falls six hours after UTC midnight.
const midnight = Date.UTC(2026, 2, 9, 6) / 1000;
const yesterday = Date.UTC(2026, 2, 8, 7) / 1000;
const now = midnight + 600;
const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';
const tsv = header + 'sample\tmeaning<br>Example.\tblue_sky\n';
const past = [{ word: 'sample', due: yesterday - 1 }];

function plan(items, as_of) {
  return { items, as_of, next_due: items.find(item => item.due > as_of)?.due ?? null };
}

async function open({ ui_lang, clock = { now }, items = past, browser, ...handlers } = {}) {
  const reads = [], writes = [], snapshots = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats() {
      snapshots.push(clock.now);
      const due = items.filter(item => item.due <= clock.now).length;
      return {
        total: items.length, due, mastered: 0, learning: items.length - due, archived: 0, tags: {},
        forecast: Array.from({ length: 7 }, (_, i) => ({
          date: new Date((clock.now + i * 86400) * 1000).toISOString().slice(0, 10), due: i ? 0 : items.length,
        })),
      };
    },
    echo_today: () => plan(items, clock.now),
    review_overdue_anki_tsv(args) { reads.push(structuredClone(args)); return tsv; },
    copy(args) { writes.push(structuredClone(args)); },
    ...handlers,
  }, undefined, undefined, { ...browser, Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return {
    ...app, reads, writes, snapshots,
    button: app.id('stats-overdue-anki-copy'), status: app.id('stats-overdue-anki-copy-status'),
  };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((ui_lang || 'default English') + ' · verify every page in queue order and copy only local overdue notes', async () => {
    const extra = Array.from({ length: 31 }, (_, j) => ({ word: 'word' + j, due: yesterday + j }));
    const items = [
      { word: 'late', due: midnight - 1 }, { word: 'boundary', due: midnight }, ...extra,
      { word: '#early', due: yesterday - 1 }, { word: 'today', due: now - 1 }, { word: 'later', due: now + 1 },
    ];
    const text = header + '&#35;early\t&lt;word&gt;<br>Example.\tblue_sky 茶\n' +
      extra.map(({ word }) => word + '\t\t\n').join('') + 'late\tfallback\t\n';
    const requests = [];
    const { id, button, status, writes } = await open({
      ui_lang, items, review_overdue_anki_tsv(args) { requests.push(structuredClone(args)); return text; },
    });
    assert.equal(id('stats-overdue').hidden, false);
    assert.equal(button.textContent, messages.statsCopyAnki[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-overdue-anki-copy stats-overdue-title');
    assert.equal(button.getAttribute('aria-describedby'), status.id);
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.textContent, messages.statsOverdueAnkiHint[i]);
    assert.equal(requests.length, 0);
    await button.click();
    assert.deepEqual(requests, [{
      words: items.map(item => item.word), due: items.map(item => item.due), asOf: now, before: midnight,
    }]);
    assert.deepEqual(writes, [{ text }]);
    assert.equal(status.textContent, messages.statsOverdueAnkiCopied[i]);
    assert.equal(id('stats-overdue-copy-status').textContent, messages.statsOverdueHint[i]);
  });

  test((ui_lang || 'default English') + ' · a late success cannot replace the overdue verification error', async () => {
    const old = Promise.withResolvers();
    let lookups = 0, copies = 0;
    const { id, button, status } = await open({
      ui_lang,
      review_overdue_anki_tsv() {
        if (++lookups === 1) return tsv;
        throw Error('synthetic changed queue');
      },
      copy: () => ++copies === 1 ? old.promise : undefined,
    });
    const first = button.click();
    await flush();
    assert.equal(copies, 1);
    await id('stats-refresh').click();
    await button.click();
    const error = status.textContent;
    old.resolve();
    await first;
    assert.equal(status.textContent, error);
    assert.ok(error.toLowerCase().includes(messages.lexOverdue[i].toLowerCase()), error);
    assert.ok(error.includes(messages.queueRefresh[i]), error);
    assert.ok(status.classList.contains('error') && button.disabled);
    assert.equal(id('stats-today-copy-status').textContent, messages.statsTodayHint[i]);
    assert.equal(copies, 1);
  });
}

test('empty, later-only and today-only queues never request TSV or write the clipboard', async () => {
  for (const items of [[], [{ word: 'future', due: now + 1 }], [{ word: 'start', due: midnight }, { word: 'due', due: now }]]) {
    const { button, status, reads, writes } = await open({ items });
    await button.onclick();
    assert.equal(status.textContent, messages.overdueReviewEmpty[0]);
    assert.equal(button.disabled, true);
    assert.equal(reads.length + writes.length, 0);
  }
});

test('a local new year east of UTC excludes the exact midnight second', async t => {
  process.env.TZ = 'Asia/Kathmandu';
  t.after(() => { process.env.TZ = 'America/Denver'; });
  const before = Date.UTC(2026, 11, 31, 18, 15) / 1000;
  const items = [{ word: 'sample', due: before - 1 }, { word: 'today', due: before }];
  const { button, reads, writes } = await open({ clock: { now: before + 1 }, items });
  await button.click();
  assert.deepEqual(reads, [{ words: ['sample', 'today'], due: [before - 1, before], before, asOf: before + 1 }]);
  assert.deepEqual(writes, [{ text: tsv }]);
});

test('a previous local day, invalid queue, rejected snapshot or incomplete Anki text prevents copying', async () => {
  let queue, reply;
  const { id, button, status, writes } = await open({
    echo_today: () => queue,
    review_overdue_anki_tsv() { if (!reply) throw Error('synthetic stale snapshot'); return reply; },
  });
  for ([queue, reply] of [
    [plan(past, midnight - 1), tsv], [plan([{ word: 'bad', due: -1 }], now), tsv],
    ...[null, header, tsv + 'extra\t\t\n', header + 'sample\tmeaning\n', header + '#deck:other\t\t\n',
      tsv.replace('column:3', 'column:2')].map(text => [plan(past, now), text]),
  ]) {
    await id('stats-refresh').click();
    await button.click();
    assert.equal(status.textContent, messages.statsOverdueAnkiStale[0]);
    assert.ok(status.classList.contains('error') && button.disabled);
    assert.equal(writes.length, 0);
  }
});

test('one lock covers both reads and the clipboard, including language changes and retry', async () => {
  const config = Promise.withResolvers(), queue = Promise.withResolvers();
  const lookup = Promise.withResolvers(), write = Promise.withResolvers();
  let copies = 0;
  const { id, button, status } = await open({
    get_config: () => config.promise, echo_today: () => queue.promise,
    review_overdue_anki_tsv: () => lookup.promise, copy: () => ++copies === 1 ? write.promise : undefined,
  });
  const others = ['overdue', 'today', 'tomorrow', 'tomorrow-anki', 'forecast'].map(name => id('stats-' + name + '-copy'));
  assert.ok(others.every(other => !other.disabled));
  const pending = button.click();
  await flush();
  assert.equal(status.textContent, messages.statsOverdueAnkiCopying[0]);
  assert.ok(button.disabled && others.every(other => other.disabled));
  queue.resolve(plan(past, now));
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.statsOverdueAnkiCopying[2]);
  assert.ok(button.disabled && others.every(other => other.disabled));
  lookup.resolve(tsv);
  await flush();
  assert.equal(copies, 1);
  assert.ok(button.disabled && others.every(other => other.disabled));
  write.reject(Error('synthetic clipboard failure'));
  await pending;
  assert.equal(status.textContent, messages.copyFailed[2]);
  assert.ok(!button.disabled && others.every(other => !other.disabled));
  await button.click();
  assert.equal(copies, 2);
  assert.equal(status.textContent, messages.statsOverdueAnkiCopied[2]);
});

test('refresh or navigation invalidates a pending snapshot before copying', async () => {
  for (const stage of ['echo_today', 'review_overdue_anki_tsv']) {
    const wait = Promise.withResolvers();
    const { id, button, writes } = await open({ [stage]: () => wait.promise });
    const pending = button.click();
    await flush();
    await id(stage === 'echo_today' ? 'stats-refresh' : 'stats-back').click();
    wait.resolve(stage === 'echo_today' ? plan(past, now) : tsv);
    await pending;
    assert.equal(writes.length, 0);
  }
});

test('an older clipboard reply cannot release a new lock or change its receipt', async () => {
  const old = Promise.withResolvers(), fresh = Promise.withResolvers();
  let copies = 0;
  const { id, button, status } = await open({ copy: () => ++copies === 1 ? old.promise : fresh.promise });
  const first = button.click();
  await flush();
  await id('stats-refresh').click();
  const second = button.click();
  await flush();
  old.reject(Error('old failure'));
  await first;
  assert.equal(status.textContent, messages.statsOverdueAnkiCopying[0]);
  assert.equal(button.disabled, true);
  fresh.resolve();
  await second;
  assert.equal(status.textContent, messages.statsOverdueAnkiCopied[0]);
  assert.equal(copies, 2);
});

test('local midnight cancels pending reads and refreshes an in-flight write without replay', async () => {
  for (const stage of ['echo_today', 'review_overdue_anki_tsv', 'copy']) {
    const clock = { now: midnight - 1 }, wait = Promise.withResolvers();
    let calls = 0;
    const { button, status, snapshots, writes } = await open({ clock, [stage]() { calls++; return wait.promise; } });
    const pending = button.click();
    await flush();
    assert.equal(calls, 1);
    clock.now = midnight;
    wait.resolve(stage === 'echo_today' ? plan(past, midnight - 1) : tsv);
    await pending;
    assert.equal(calls, 1);
    assert.equal(writes.length, 0);
    assert.deepEqual(snapshots, [midnight - 1, midnight]);
    assert.equal(status.textContent, messages.statsOverdueAnkiHint[0]);
  }
});

test('an empty local queue reopens at midnight while the UTC report stays current', async () => {
  const clock = { now: midnight - 1 }, timers = new Set();
  const { button, status, reads, writes } = await open({
    clock, items: [{ word: 'sample', due: yesterday }],
    browser: {
      setTimeout(run, delay) { const job = { run, delay }; timers.add(job); return job; },
      clearTimeout(job) { timers.delete(job); },
    },
  });
  await button.click();
  assert.equal(button.disabled, true);
  assert.equal(status.textContent, messages.overdueReviewEmpty[0]);
  clock.now = midnight;
  const timer = [...timers].find(job => job.delay === 1000);
  timer.run();
  assert.equal(button.disabled, false);
  await button.click();
  assert.equal(reads[0].before, midnight);
  assert.deepEqual(writes, [{ text: tsv }]);
  timer.run();
  assert.equal(status.textContent, messages.statsOverdueAnkiCopied[0]);
});

test('a local-midnight refresh keeps the goal draft and the new export locked until Cancel', async () => {
  const clock = { now: midnight - 1 }, wait = Promise.withResolvers();
  const { id, button, writes } = await open({
    clock, review_overdue_anki_tsv: () => wait.promise,
    vocabulary_stats: () => ({
      total: 1, due: 1, mastered: 0, learning: 0, archived: 0, tags: {},
      daily_goal: 15, current_streak: 0, today: { reviewed: 0 },
      recent_reviews: Array.from({ length: 7 }, (_, i) => ({
        date: new Date((clock.now + (i - 6) * 86400) * 1000).toISOString().slice(0, 10), reviewed: 0,
      })),
    }),
  });
  const pending = button.click();
  await flush();
  await id('stats-goal-edit').click();
  id('stats-goal-input').value = '23';
  clock.now = midnight;
  wait.resolve(tsv);
  await pending;
  assert.equal(id('stats-goal-editor').hidden, false);
  assert.equal(id('stats-goal-input').value, '23');
  assert.equal(button.disabled, true);
  await button.onclick();
  assert.equal(writes.length, 0);
  await id('stats-goal-cancel').click();
  assert.equal(button.disabled, false);
});

test('a next-due or UTC day change during native formatting blocks stale clipboard text', async () => {
  for (const boundary of [now + 1, Date.UTC(2026, 2, 10) / 1000]) {
    const clock = { now }, wait = Promise.withResolvers();
    const { button, writes } = await open({
      clock, echo_today: () => ({ ...plan(past, now), next_due: boundary === now + 1 ? boundary : null }),
      review_overdue_anki_tsv: () => wait.promise,
    });
    const pending = button.click();
    await flush();
    clock.now = boundary;
    wait.resolve(tsv);
    await pending;
    assert.equal(writes.length, 0);
  }
});
