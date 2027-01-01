const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const day = 86_400;
const midnight = Date.UTC(2024, 1, 29) / 1000;
const noon = midnight + day / 2;

function queue(items = [['first', noon]], as_of = noon) {
  const ready = items.filter(([, due]) => due <= as_of);
  return {
    as_of, next_due: items.find(([, due]) => due > as_of)?.[1] ?? null, ready_count: ready.length,
    items: items.map(([word, due]) => ({ word, due, interval_days: 2 })),
    round: {
      cards: ready.slice(0, 30).map(([word]) => ({ word, gloss: 'card only', sightings: [] })),
      progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
    },
  };
}

async function open({ ui_lang, now = () => noon, browser, ...handlers } = {}) {
  const writes = [], reads = [];
  const { id } = await start('index', { ui_lang }, {
    lexicon_list: () => [], echo_today: () => queue(),
    review_queue_meanings(args) {
      reads.push(structuredClone(args));
      return args.words.map(word => 'meaning of ' + word);
    },
    copy: ({ text }) => writes.push(text), ...handlers,
  }, undefined, undefined, { ...browser, Date: class extends Date { static now() { return now() * 1000; } } });
  await id('lex-today').click();
  return { id, button: id('queue-copy'), status: id('queue-copy-status'), writes, reads };
}

const headers = [
  '| Word | Meaning | Due date (UTC) | Days overdue |',
  '| 词条 | 释义 | 到期日（UTC） | 逾期天数 |',
  '| 詞條 | 釋義 | 到期日（UTC） | 逾期天數 |',
];
for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  const locale = ui_lang || 'default English';
  test(locale + ' · full queue order, escaped cells and UTC calendar days, including later today', async () => {
    const items = [
      ['a|b', midnight - 1], ['old', midnight - 3 * day], ['now', midnight],
      ...Array.from({ length: 28 }, (_, j) => ['w' + j, noon]),
      ['later', midnight + day - 1],
    ];
    const plan = queue(items);
    let payload;
    const { id, button, status, writes } = await open({
      ui_lang, echo_today: () => plan,
      review_queue_meanings(args) {
        payload = structuredClone(args);
        return ['a|b\r\n*bold* <x>&', 'second', '', ...items.slice(3).map(([word]) => 'def ' + word)];
      },
    });
    assert.equal(button.textContent, messages.statsCopyMarkdown[i]);
    assert.equal(button.getAttribute('title'), messages.queueCopyTip[i]);
    assert.equal(button.getAttribute('aria-describedby'), 'queue-summary queue-copy-status');
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.getAttribute('aria-atomic'), 'true');
    id('queue-next').click();
    assert.equal(id('queue-rows').children.length, 2);
    await button.click();
    assert.deepEqual(payload, { words: items.map(x => x[0]), due: items.map(x => x[1]), asOf: noon, tag: null });
    assert.deepEqual(writes, [[
      '# ' + messages.queueTitle[i] + ' · 2024-02-29 (UTC)', '', headers[i], '| --- | --- | --- | --- |',
      '| a\\|b | a\\|b \\*bold\\* &lt;x&gt;&amp; | 2024-02-28 | 1 |',
      '| old | second | 2024-02-26 | 3 |', '| now |  | 2024-02-29 | 0 |',
      ...Array.from({ length: 28 }, (_, j) => '| w' + j + ' | def w' + j + ' | 2024-02-29 | 0 |'),
      '| later | def later | 2024-02-29 | 0 |', '',
    ].join('\n')]);
    assert.equal(status.textContent, messages.queueCopied[i]);
    assert.equal(button.disabled, false);
    assert.equal(id('queue-page').textContent, '2 / 2');
  });

  test(locale + ' · empty disables both direct and normal clicks, later-only remains copyable', async () => {
    let plan = queue([]);
    const { id, button, status, reads, writes } = await open({ ui_lang, echo_today: () => plan });
    assert.equal(button.disabled, true);
    await button.click();
    await button.onclick();
    assert.deepEqual([reads.length, writes.length, status.textContent], [0, 0, '']);
    plan = queue([['later', noon + 1]]);
    await id('rv-refresh').click();
    assert.equal(id('queue-start').hidden, true);
    await button.click();
    assert.match(writes[0], /\| later \| meaning of later \| 2024-02-29 \| 0 \|/);
    assert.equal(status.textContent, messages.queueCopied[i]);
  });
}

test('a later-only tag queue sends its exact filter and escapes the tag in the heading', async () => {
  const activity = { added: 0, reviewed: 0 };
  const { id, button, reads, writes } = await open({
    vocabulary_stats: () => ({
      total: 2, due: 1, learning: 2, archived: 0, mastered: 0,
      today: activity, last_7: activity, last_30: activity,
      tags: { 'a*b': { active: 1, due: 1, archived: 0, mastered: 0 } },
    }),
    echo_tag: () => queue([['ferry', noon + 1]]),
  });
  await id('lex-stats-open').click();
  await id('stats-tag-list').children[0].querySelector('.tag-review-start').click();
  await button.click();
  assert.deepEqual(reads, [{ words: ['ferry'], due: [noon + 1], asOf: noon, tag: 'a*b' }]);
  assert.equal(writes[0].split('\n')[0], '# Today’s queue · 2024-02-29 (UTC) · #a\\*b');
});

test('stale, malformed and unverified snapshots never copy a partial list', async () => {
  let plan = queue([['old', noon - day]], noon - day);
  let mode = 0;
  const { id, button, status, writes } = await open({
    echo_today: () => plan,
    review_queue_meanings() {
      if (mode === 0) throw Error('synthetic change');
      return [[], [null], ['valid']][mode - 1];
    },
  });
  for (plan of [plan, queue([['tomorrow', midnight + day]]), queue([['bad', -1]])]) {
    await id('rv-refresh').click();
    assert.equal(button.disabled, true);
    assert.equal(status.textContent, messages.queueCopyStale[0]);
    await button.onclick();
  }
  plan = queue();
  for (; mode < 3; mode++) {
    await id('rv-refresh').click();
    await button.click();
    assert.equal(status.textContent, messages.queueCopyStale[0]);
    assert.ok(status.classList.contains('error'));
    assert.equal(button.disabled, true);
    await button.onclick();
  }
  assert.equal(writes.length, 0);
  await id('rv-refresh').click();
  await button.click();
  assert.equal(writes.length, 1);
  assert.ok(!status.classList.contains('error'));
});

test('copy and flashcards share the busy lock, late config translates pending and retry feedback', async () => {
  const pending = Promise.withResolvers(), config = Promise.withResolvers();
  let copies = 0, saves = 0;
  const { id, button, status } = await open({
    get_config: () => config.promise, copy: () => ++copies === 1 ? pending.promise : undefined,
    export_review_flashcards: () => { saves++; },
  });
  const save = id('queue-flashcards');
  id('rv-goal-edit').click();
  assert.equal(button.disabled, true);
  await button.onclick();
  id('rv-goal-cancel').click();
  const request = button.click();
  await flush();
  assert.ok(button.disabled && save.disabled);
  await button.onclick();
  await save.onclick();
  assert.deepEqual([copies, saves], [1, 0]);
  assert.equal(status.textContent, messages.queueCopying[0]);
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.queueCopying[2]);
  pending.reject(Error('synthetic clipboard failure'));
  await request;
  assert.equal(status.textContent, messages.reviewReceiptCopyFailed[2]);
  assert.ok(status.classList.contains('error'));
  assert.ok(!button.disabled && !save.disabled);
  await button.click();
  assert.equal(copies, 2);
  assert.equal(status.textContent, messages.queueCopied[2]);
  assert.ok(!status.classList.contains('error'));
});

for (const [ui_lang, i] of [['zh-CN', 1], ['zh-TW', 2]]) {
  test(ui_lang + ' · late language updates the copy description and visible page without restarting the lookup', async () => {
    const config = Promise.withResolvers(), pending = Promise.withResolvers();
    const items = Array.from({ length: 30 }, (_, j) => ['item' + j, noon]);
    items.push(['later', noon + 60]);
    let loads = 0, lookups = 0;
    const { id, button, status, writes } = await open({
      get_config: () => config.promise,
      echo_today() { loads++; return queue(items); },
      review_queue_meanings() { lookups++; return pending.promise; },
    });
    id('queue-next').click();
    id('queue-scroll').scrollTop = 24;
    const request = button.click();
    config.resolve({ ui_lang });
    await flush();
    assert.equal(id('queue-summary').textContent, messages.queueSummary[i].replace('{ready}', 30).replace('{later}', 1));
    assert.equal(id('queue-start').textContent, messages.queueStart[i].replace('{count}', 30));
    assert.equal(id('queue-dictation').textContent, messages.dictationStartAction[i] + ' · 30');
    assert.equal(id('queue-rows').querySelector('small').textContent, messages.queueLater[i]);
    assert.equal(id('queue-page').textContent, '2 / 2');
    assert.equal(id('queue-scroll').scrollTop, 24);
    assert.equal(status.textContent, messages.queueCopying[i]);
    assert.equal(button.disabled, true);
    pending.resolve(items.map(([word]) => 'meaning ' + word));
    await request;
    assert.deepEqual([loads, lookups, writes.length], [1, 1, 1]);
    assert.equal(writes[0].split('\n')[2], headers[i]);
    assert.equal(status.textContent, messages.queueCopied[i]);
  });
}

test('late language updates the empty queue description without enabling copy', async () => {
  const config = Promise.withResolvers();
  const { id, button, reads, writes } = await open({
    get_config: () => config.promise, echo_today: () => queue([]),
  });
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(id('queue-empty').textContent, messages.nothingDue[2]);
  assert.equal(id('queue-summary').textContent, messages.queueSummary[2].replace('{ready}', 0).replace('{later}', 0));
  assert.equal(button.disabled, true);
  await button.onclick();
  assert.deepEqual([reads, writes], [[], []]);
});

test('refresh, starting a round and leaving invalidate an outstanding meaning lookup', async () => {
  for (const action of ['rv-refresh', 'queue-start', 'rv-quit']) {
    const pending = Promise.withResolvers(), plan = queue();
    const { id, button, status, writes } = await open({
      echo_today: () => plan, review_queue_meanings: () => pending.promise,
    });
    const attempt = button.click();
    await id(action).click();
    pending.resolve(['late']);
    await attempt;
    assert.equal(writes.length, 0, action);
    assert.equal(status.textContent, '', action);
    assert.equal(button.disabled, action !== 'rv-refresh');
  }
});

for (const fail of [false, true]) {
  test('a late clipboard ' + (fail ? 'failure' : 'success') + ' cannot unlock or replace a newer copy', async () => {
    const old = Promise.withResolvers(), fresh = Promise.withResolvers(), plan = queue();
    let copies = 0;
    const { id, button, status } = await open({
      echo_today: () => plan, copy: () => ++copies === 1 ? old.promise : fresh.promise,
    });
    const first = button.click();
    await flush();
    await id('rv-refresh').click();
    const second = button.click();
    await flush();
    assert.equal(copies, 2);
    if (fail) old.reject(Error('synthetic'));
    else old.resolve();
    await first;
    assert.equal(status.textContent, messages.queueCopying[0]);
    assert.equal(button.disabled, true);
    fresh.resolve();
    await second;
    assert.equal(status.textContent, messages.queueCopied[0]);
    assert.equal(button.disabled, false);
  });
}

test('a delayed timer on wake triggers one new read and copies only the new UTC day in either direction', async () => {
  for (const shift of [day, -day]) {
    let now = noon, loads = 0;
    const { button, reads, writes } = await open({
      now: () => now, echo_today: () => queue([['v' + ++loads, now]], now),
    });
    now += shift;
    await button.click();
    assert.equal(loads, 2);
    assert.deepEqual(reads.map(r => r.words), [['v2']]);
    assert.equal(writes.length, 1);
    assert.ok(writes[0].includes(shift > 0 ? '2024-03-01' : '2024-02-28'));
  }
});

test('superseding a midnight reload cancels its copy even when the replacement is valid', async () => {
  let now = noon, loads = 0;
  const pending = Promise.withResolvers();
  const { id, button, reads, writes } = await open({
    now: () => now, echo_today: () => ++loads === 2 ? pending.promise : queue([['current', now]], now),
  });
  now += day;
  const attempt = button.click();
  assert.ok(button.disabled);
  await button.onclick();
  await id('rv-refresh').click();
  pending.resolve(queue([['old', now]], now));
  await attempt;
  assert.deepEqual([loads, reads.length, writes.length], [3, 0, 0]);
  assert.equal(button.disabled, false);
});

test('crossing midnight during lookup or write discards the receipt and never replays the action', async () => {
  for (const stage of ['lookup', 'write']) {
    const pending = Promise.withResolvers();
    let now = noon, loads = 0, copies = 0;
    const { button, status } = await open({
      now: () => now, echo_today: () => queue([['v' + ++loads, now]], now),
      review_queue_meanings: () => stage === 'lookup' ? pending.promise : ['valid'],
      copy() { copies++; return pending.promise; },
    });
    const request = button.click();
    await flush();
    now += day;
    pending.resolve(['late']);
    await request;
    assert.equal(loads, 2);
    assert.equal(copies, stage === 'lookup' ? 0 : 1);
    assert.equal(status.textContent, '');
    assert.equal(button.disabled, false);
  }
});

test('next-due timer invalidates a pending copy before its own read finishes', async () => {
  let timer, now = noon, loads = 0;
  const pending = Promise.withResolvers(), refresh = Promise.withResolvers();
  const { button, status, writes } = await open({
    browser: { setTimeout(fn, delay) { if (delay === 60000) timer = fn; return 1; } },
    now: () => now, echo_today: () => ++loads === 1 ? queue([['later', noon + 60]]) : refresh.promise,
    review_queue_meanings: () => pending.promise,
  });
  const request = button.click();
  now += 60;
  const reloading = timer();
  pending.resolve(['late']);
  await request;
  assert.ok(button.disabled);
  assert.equal(writes.length, 0);
  refresh.resolve(queue([['later', now]], now));
  await reloading;
  assert.equal(status.textContent, '');
  assert.equal(button.disabled, false);
});

test('an expired clipboard reply refreshes behind the open goal editor without losing the draft', async () => {
  let now = noon, loads = 0, copies = 0;
  const pending = Promise.withResolvers();
  const { id, button, status } = await open({
    now: () => now, echo_today: () => queue([['v' + ++loads, now]], now),
    copy() { copies++; return pending.promise; },
  });
  const request = button.click();
  await flush();
  id('rv-goal-edit').click();
  id('rv-goal-input').value = '27';
  now += day;
  pending.resolve();
  await request;
  assert.deepEqual([loads, copies], [2, 1]);
  assert.equal(status.textContent, '');
  assert.equal(id('rv-goal-editor').hidden, false);
  assert.equal(id('rv-goal-input').value, '27');
  assert.equal(button.disabled, true);
  id('rv-goal-cancel').click();
  assert.equal(button.disabled, false);
});

test('a failed, still old or empty wake-up read cannot write the earlier queue', async () => {
  for (const mode of ['failed', 'old', 'empty']) {
    let now = noon, loads = 0;
    const { button, reads, writes } = await open({
      now: () => now, echo_today() {
        if (++loads === 1 || mode === 'old') return queue();
        if (mode === 'failed') throw Error('synthetic read failure');
        return queue([], now);
      },
    });
    now += day;
    await button.click();
    assert.equal(button.disabled, true);
    await button.onclick();
    assert.deepEqual([loads, reads.length, writes.length], [2, 0, 0]);
  }
});
