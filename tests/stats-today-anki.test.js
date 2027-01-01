const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

process.env.TZ = 'America/Denver';
const day = 86_400;
const utc = Date.UTC(2026, 0, 5) / 1000;
const now = utc + 3600;
const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';
const tsv = header + 'sample\tmeaning<br>Example.\tblue_sky\n';

function plan(items, as_of) {
  return {
    items, as_of, next_due: items.find(item => item.due > as_of)?.due ?? null,
    round: { cards: [{ word: 'not a queue row', gloss: 'unrelated' }] },
  };
}

function stats(at, count = 1, total = 50) {
  return {
    total, due: 0, mastered: 0, learning: total, archived: 0, tags: {},
    forecast: Array.from({ length: 7 }, (_, i) => ({
      date: new Date((at + i * day) * 1000).toISOString().slice(0, 10), due: i ? 0 : count,
    })),
  };
}

async function open({ ui_lang, clock = { now }, items = [{ word: 'sample', due: now + 300 }], ...handlers } = {}) {
  const reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats: () => stats(clock.now, items.length),
    echo_today: () => plan(items, clock.now),
    review_queue_anki_tsv(args) { reads.push(structuredClone(args)); return tsv; },
    copy: args => writes.push(structuredClone(args)),
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return { ...app, button: app.id('stats-today-copy'), status: app.id('stats-today-copy-status'), reads, writes };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  const locale = ui_lang || 'default English';
  test(locale + ' · keyboard copy preserves all pages, exact due times and the native Anki text', async () => {
    const items = Array.from({ length: 34 }, (_, j) => ({ word: 'word' + j, due: utc - 100 + j }));
    items.push({ word: 'later', due: utc + day - 1 });
    const text = header + items.map(({ word }) => word + '\tA B<br>&lt;example&gt;\ttag_one 茶\n').join('');
    let plans = 0;
    const snapshots = [];
    const { id, button, status, keydown, writes } = await open({
      ui_lang, items,
      echo_today() { plans++; return plan(items, now); },
      review_queue_anki_tsv(args) { snapshots.push(structuredClone(args)); return text; },
    });
    assert.equal(id('stats-today').hidden, false);
    assert.equal(id('stats-today-title').textContent, messages.statsTodayQueue[i]);
    assert.equal(button.textContent, messages.statsCopyAnki[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-today-copy stats-today-title');
    assert.equal(button.getAttribute('aria-describedby'), status.id);
    assert.equal(status.textContent, messages.statsTodayHint[i]);
    assert.equal(plans, 0);
    assert.equal(snapshots.length, 0);
    assert.equal(button.disabled, false);
    button.focus();
    keydown('Enter');
    await flush();
    assert.equal(plans, 1);
    assert.deepEqual(snapshots, [{ words: items.map(x => x.word), due: items.map(x => x.due), asOf: now }]);
    assert.deepEqual(writes, [{ text }]);
    assert.equal(status.textContent, messages.statsTodayCopied[i]);
    assert.equal(button.disabled, false);
  });

  test(locale + ' · an empty book, empty forecast day or newly empty queue never touches the clipboard', async () => {
    let data = stats(now, 0, 0), plans = 0;
    const { id, button, status, reads, writes } = await open({
      ui_lang, vocabulary_stats: () => data, echo_today() { plans++; return plan([], now); },
    });
    for (data of [stats(now, 0, 0), stats(now, 0), stats(now, 1)]) {
      await id('stats-refresh').click();
      await button.onclick();
      assert.ok(button.disabled);
      assert.equal(status.textContent, messages.statsTodayEmpty[i]);
      assert.ok(!status.classList.contains('error'));
    }
    assert.equal(plans, 1);
    assert.equal(reads.length + writes.length, 0);
  });
}

test('a later-only queue remains available without a forecast or any due-now words', async () => {
  const { button, reads, writes } = await open({ vocabulary_stats: () => ({ ...stats(now), forecast: null }) });
  await button.click();
  assert.deepEqual(reads, [{ words: ['sample'], due: [now + 300], asOf: now }]);
  assert.deepEqual(writes, [{ text: tsv }]);
});

test('a missing or altered import directive cannot silently change how Anki reads the cards', async () => {
  let reply;
  const { id, button, status, writes } = await open({ review_queue_anki_tsv: () => reply });
  for (reply of [
    tsv.replace('#html:true\n', ''),
    tsv.replace('#tags column:3', '#tags column:2'),
    tsv.replace('#columns:Front\tBack\tTags\n', ''),
    tsv + '#deck:unexpected\n',
    tsv.replace('meaning', 'line\ranother'),
  ]) {
    await id('stats-refresh').click();
    await button.click();
    assert.equal(writes.length, 0);
    assert.equal(status.textContent, messages.queueCopyStale[0]);
    assert.ok(button.disabled);
  }
});

test('invalid plans and failed snapshot verification disable copy until refresh', async () => {
  const valid = plan([{ word: 'sample', due: now }], now);
  let queue, answer, verifications = 0;
  const { id, button, status, writes } = await open({
    echo_today() { if (!queue) throw Error('synthetic read failure'); return queue; },
    review_queue_anki_tsv() {
      verifications++;
      if (answer === undefined) throw Error('synthetic reschedule');
      return answer;
    },
  });
  async function stale() {
    await id('stats-refresh').click();
    await button.click();
    assert.equal(status.textContent, messages.queueCopyStale[0]);
    assert.ok(button.disabled && status.classList.contains('error'));
    assert.equal(writes.length, 0);
  }
  for (queue of [null, {}, { ...valid, as_of: now - day }, { ...valid, as_of: now + 1 },
    { ...valid, next_due: now }, plan([{ word: ' ', due: now }], now),
    plan([{ word: 'future', due: utc + day }], now)]) await stale();
  assert.equal(verifications, 0);
  queue = valid;
  const invalid = [undefined, null, [], '  ', header, header + 'sample\tmeaning\n',
    header + '\tmeaning\ttag\n', tsv + 'extra\t\t\n'];
  for (answer of invalid) await stale();
  assert.equal(verifications, invalid.length);
  answer = tsv;
  await id('stats-refresh').click();
  await button.click();
  assert.deepEqual(writes, [{ text: tsv }]);
});

test('the export lock spans both reads and clipboard, with late localization and retry', async () => {
  const config = Promise.withResolvers(), wait = Promise.withResolvers(), clipboard = Promise.withResolvers();
  let lookups = 0, copies = 0;
  const { id, button, status } = await open({
    get_config: () => config.promise,
    review_queue_anki_tsv() { lookups++; return wait.promise; },
    copy() { if (++copies === 1) return clipboard.promise; },
  });
  const pending = button.click();
  await flush();
  assert.equal(status.textContent, messages.statsTodayCopying[0]);
  assert.ok(button.disabled && id('stats-tomorrow-copy').disabled && id('stats-forecast-copy').disabled);
  await button.onclick();
  await id('stats-forecast-copy').onclick();
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.statsTodayCopying[2]);
  wait.resolve(tsv);
  await flush();
  assert.ok(button.disabled);
  assert.equal(copies, 1);
  assert.equal(lookups, 1);
  clipboard.reject(Error('synthetic clipboard failure'));
  await pending;
  assert.equal(status.textContent, messages.copyFailed[2]);
  assert.ok(status.classList.contains('error'));
  assert.equal(button.disabled, false);
  await button.click();
  assert.equal(copies, 2);
  assert.equal(status.textContent, messages.statsTodayCopied[2]);
  assert.ok(!status.classList.contains('error'));
});

test('refresh or navigation cancels a pending queue read or TSV lookup', async () => {
  for (const stage of ['echo_today', 'review_queue_anki_tsv']) {
    for (const action of ['stats-refresh', 'stats-back']) {
      const wait = Promise.withResolvers();
      const { id, button, reads, writes } = await open({ [stage]: () => wait.promise });
      const pending = button.click();
      await flush();
      await id(action).click();
      wait.resolve(stage === 'echo_today' ? plan([{ word: 'sample', due: now }], now) : tsv);
      await pending;
      assert.equal(reads.length + writes.length, 0);
    }
  }
});

test('a next-due boundary or UTC midnight invalidates a pending lookup but local midnight alone does not', async () => {
  const local = utc + 7 * 3600;
  for (const boundary of [now + 300, local, utc + day]) {
    const clock = { now }, wait = Promise.withResolvers();
    const { button, status, writes } = await open({
      clock, items: [{ word: 'sample', due: boundary === now + 300 ? boundary : now }],
      review_queue_anki_tsv: () => wait.promise,
    });
    const pending = button.click();
    await flush();
    clock.now = boundary;
    wait.resolve(tsv);
    await pending;
    assert.equal(writes.length, boundary === local ? 1 : 0);
    const expected = boundary === local ? messages.statsTodayCopied
      : boundary === utc + day ? messages.statsTodayHint : messages.queueCopyStale;
    assert.equal(status.textContent, expected[0]);
  }
});

test('a late clipboard failure cannot unlock a newer copy or replace its receipt', async () => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  let copies = 0;
  const { id, button, status } = await open({ copy: () => ++copies === 1 ? first.promise : second.promise });
  const old = button.click();
  await flush();
  await id('stats-refresh').click();
  const fresh = button.click();
  await flush();
  first.reject(Error('synthetic late failure'));
  await old;
  assert.ok(button.disabled);
  assert.equal(status.textContent, messages.statsTodayCopying[0]);
  second.resolve();
  await fresh;
  assert.equal(status.textContent, messages.statsTodayCopied[0]);
  assert.equal(copies, 2);
});

test('a clipboard receipt after the next due time refreshes stats without replaying the write', async () => {
  for (const failed of [false, true]) {
    const clock = { now }, wait = Promise.withResolvers();
    let loads = 0, attempts = 0;
    const { button, status } = await open({
      clock,
      vocabulary_stats() { loads++; return stats(clock.now); },
      copy() { attempts++; return wait.promise; },
    });
    const pending = button.click();
    await flush();
    assert.equal(attempts, 1);
    clock.now += 300;
    if (failed) wait.reject(Error('synthetic late failure'));
    else wait.resolve();
    await pending;
    assert.deepEqual([loads, attempts], [2, 1]);
    assert.equal(status.textContent, messages.statsTodayHint[0]);
    assert.equal(button.disabled, false);
  }
});

test('a UTC rollover during lookup preserves the goal draft and keeps the new queue locked until Cancel', async () => {
  const clock = { now }, wait = Promise.withResolvers();
  const { id, button, writes } = await open({
    clock, review_queue_anki_tsv: () => wait.promise,
    vocabulary_stats: () => ({
      ...stats(clock.now), daily_goal: 15, current_streak: 0, today: { reviewed: 0 },
      recent_reviews: Array.from({ length: 7 }, (_, i) => ({
        date: new Date((clock.now + (i - 6) * day) * 1000).toISOString().slice(0, 10), reviewed: 0,
      })),
    }),
  });
  const pending = button.click();
  await flush();
  await id('stats-goal-edit').click();
  id('stats-goal-input').value = '23';
  clock.now += day;
  wait.resolve(tsv);
  await pending;
  assert.equal(id('stats-goal-editor').hidden, false);
  assert.equal(id('stats-goal-input').value, '23');
  assert.ok(button.disabled);
  await button.onclick();
  assert.equal(writes.length, 0);
  await id('stats-goal-cancel').click();
  assert.equal(button.disabled, false);
});

test('waking on a new UTC date reloads before copy and a midnight receipt never replays the write', async () => {
  const clock = { now }, wait = Promise.withResolvers(), events = [];
  const { button, status } = await open({
    clock,
    vocabulary_stats() { events.push('stats'); return stats(clock.now); },
    echo_today() { events.push('plan'); return plan([{ word: 'sample', due: clock.now }], clock.now); },
    copy() { events.push('copy'); return wait.promise; },
  });
  clock.now += day;
  const pending = button.click();
  await flush();
  assert.deepEqual(events, ['stats', 'stats', 'plan', 'copy']);
  clock.now += day;
  wait.resolve();
  await pending;
  assert.deepEqual(events, ['stats', 'stats', 'plan', 'copy', 'stats']);
  assert.equal(status.textContent, messages.statsTodayHint[0]);
});
