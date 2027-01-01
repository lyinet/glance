const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const now = Date.UTC(2026, 11, 31, 12) / 1000;
const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';
const note = header + 'sample\tmeaning\ttag\n';
const sample = { word: 'sample', stage: 0, due: now - 2 };
const queue = { as_of: now, next_due: null, items: [sample] };

async function open({ ui_lang, clock = { now }, browser, snapshot = () => queue,
  tsv = () => note, copy, stats, ...handlers } = {}) {
  const reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats() {
      const plan = snapshot(), due = plan?.items?.length ?? 0;
      return {
        total: 50, due, mastered: 0, learning: 50 - due, archived: 0, tags: {},
        weak_queue: structuredClone(plan), ...stats,
      };
    },
    review_upcoming_queue: ({ start }) => [['future', start]],
    review_weak_anki_tsv(args) { reads.push(structuredClone(args)); return tsv(args); },
    copy(args) { writes.push(structuredClone(args)); return copy?.(); },
    ...handlers,
  }, undefined, undefined, { ...browser, Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return {
    ...app, reads, writes, count: app.id('stats-weak-count'),
    button: app.id('stats-weak-anki-copy'), status: app.id('stats-weak-anki-copy-status'),
  };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((ui_lang || 'default English') + ' · copies the full native weak ranking with the same stages and due seconds', async () => {
    const items = [
      { word: '#shared', due: now, stage: 0 }, { word: 'plain', due: now, stage: 0 },
      ...Array.from({ length: 32 }, (_, j) => ({ word: 'older' + j, stage: 3, due: now - 100 + j })),
    ];
    const plan = { as_of: now, next_due: now + 1, items };
    const text = header + '&#35;shared\ta &lt;&amp;&gt;<br>line<br>Example.\ttwo_words 茶\n' +
      items.slice(1).map(({ word }) => word + '\tfallback\t\n').join('');
    const { id, count, button, status, reads, writes } = await open({ ui_lang, snapshot: () => plan, tsv: () => text });
    assert.ok(!id('stats-weak').hidden && !id('stats-weak-review').disabled && !button.disabled);
    assert.equal(button.textContent, messages.statsCopyAnki[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-weak-anki-copy stats-weak-count');
    assert.equal(button.getAttribute('aria-describedby'), 'stats-weak-anki-copy-status');
    assert.equal(count.textContent, messages.statsWeakCount[i].replace('{count}', '34'));
    assert.equal(status.textContent, messages.statsWeakAnkiHint[i]);
    assert.equal(reads.length + writes.length, 0);
    await button.click();
    assert.deepEqual(reads, [{ snapshot: plan }]);
    assert.deepEqual(writes, [{ text }]);
    assert.equal(status.textContent, messages.statsWeakAnkiCopied[i]);
    assert.equal(id('stats-upcoming-anki-copy-status').textContent, messages.statsUpcomingAnkiHint[i]);
  });

  test((ui_lang || 'default English') + ' · an empty book or no weak words due leaves the clipboard untouched', async () => {
    for (const total of [0, 10]) {
      const { id, count, button, status, reads, writes } = await open({
        ui_lang, snapshot: () => ({ ...queue, items: [] }), stats: { total, learning: total },
      });
      assert.equal(count.textContent, messages.statsWeakCount[i].replace('{count}', '0'));
      assert.equal(status.textContent, messages.statsWeakAnkiEmpty[i]);
      assert.ok(button.disabled && id('stats-weak-review').disabled);
      await button.onclick();
      assert.equal(reads.length + writes.length, 0);
    }
  });
}

test('inconsistent stats, duplicate words, malformed rows and expired previews fail closed', async () => {
  let plan;
  const { id, count, button, status, reads, writes } = await open({ snapshot: () => plan });
  for (plan of [null, {}, { ...queue, next_due: now }, { ...queue, as_of: now + 1 },
    { ...queue, as_of: now - 86400 }, { ...queue, next_due: 'later' },
    { ...queue, items: [sample, sample] }, { ...queue, items: [{ ...sample, word: ' ' }] },
    { ...queue, items: [{ ...sample, due: now + 1 }] }, { ...queue, items: [{ ...sample, stage: -1 }] }]) {
    await id('stats-refresh').click();
    assert.equal(count.textContent, '—');
    assert.ok(button.disabled && status.classList.contains('error'));
    assert.equal(status.textContent, messages.statsWeakAnkiStale[0]);
    await button.onclick();
  }
  assert.equal(reads.length + writes.length, 0);
  const mismatch = await open({ stats: { due: 2 } });
  assert.ok(mismatch.button.disabled && !mismatch.id('stats-weak-review').disabled);
  assert.equal(mismatch.count.textContent, '—');
});

test('a stale native snapshot, truncated TSV or extra directive clears the count until Refresh', async () => {
  let reply;
  const { id, button, count, status, writes } = await open({
    tsv() { if (!reply) throw Error('synthetic schedule change'); return reply; },
  });
  for (reply of [null, header, note + 'extra\t\t\n', header + 'x\tbad\n', header + '\tback\ttag\n',
    header + '#deck:bad\tback\ttag\n', note.replace('tab', 'comma'), note.replace('meaning', 'bad\rrow')]) {
    await id('stats-refresh').click();
    await button.click();
    assert.ok(button.disabled && status.classList.contains('error'));
    assert.equal(status.textContent, messages.statsWeakAnkiStale[0]);
    assert.equal(count.textContent, '—');
    await button.onclick();
    assert.equal(writes.length, 0);
  }
  reply = note;
  await id('stats-refresh').click();
  await button.click();
  assert.deepEqual(writes, [{ text: note }]);
});

test('a new due word invalidates the displayed queue before the click or during native encoding', async () => {
  for (const before of [true, false]) {
    const clock = { now }, lookup = Promise.withResolvers();
    const { button, count, status, reads, writes } = await open({
      clock, snapshot: () => ({ ...queue, next_due: now + 1 }), tsv: () => lookup.promise,
    });
    if (before) clock.now++;
    const pending = button.click();
    await flush();
    clock.now = now + 1;
    lookup.resolve(note);
    await pending;
    assert.equal(reads.length, before ? 0 : 1);
    assert.equal(writes.length, 0);
    assert.equal(status.textContent, messages.statsWeakAnkiStale[0]);
    assert.ok(button.disabled);
    assert.equal(count.textContent, '—');
  }
});

function timedQueue(initial = []) {
  const clock = { now }, timers = new Set(), next = now + 13;
  const browser = {
    setTimeout(run, delay) {
      const timer = { run, delay };
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { timers.delete(timer); },
  };
  const timer = delay => [...timers].find(job => job.delay === delay);
  const snapshot = () => clock.now < next
    ? { as_of: now, next_due: next, items: initial }
    : { as_of: clock.now, next_due: null, items: [...initial, { ...sample, due: next }] };
  return { clock, timer, options: { clock, browser, snapshot } };
}

test('the next due second refreshes empty and nonempty weak counts without a clipboard write', async () => {
  for (const initial of [[], [{ ...sample, word: 'earlier' }]]) {
    const { clock, timer, options } = timedQueue(initial);
    const { id, count, button, status, reads, writes } = await open(options);
    const wake = timer(13000);
    assert.ok(wake, 'missing next-due timer');
    assert.equal(button.disabled, !initial.length);
    clock.now += 13;
    await wake.run();
    assert.equal(count.textContent, 'Weak words (' + (initial.length + 1) + ')');
    assert.equal(id('stats-due').textContent, String(initial.length + 1));
    assert.ok(!button.disabled && !id('stats-weak-review').disabled);
    assert.equal(status.textContent, messages.statsWeakAnkiHint[0]);
    assert.equal(reads.length + writes.length, 0);
    if (!initial.length) {
      await button.click();
      assert.equal(reads[0].snapshot.items[0].due, clock.now);
      assert.deepEqual(writes, [{ text: note }]);
    }
  }
});

test('a due timer cannot interrupt another export and catches up after its receipt', async () => {
  const { clock, timer, options } = timedQueue();
  const wait = Promise.withResolvers();
  const { id, count, button, writes } = await open({
    ...options, review_upcoming_anki_tsv: () => header + 'future\tmeaning\t\n', copy: () => wait.promise,
  });
  const wake = timer(13000);
  assert.ok(wake, 'missing next-due timer');
  const pending = id('stats-upcoming-anki-copy').click();
  await flush();
  clock.now += 13;
  await wake.run();
  assert.equal(count.textContent, 'Weak words (0)');
  assert.ok(button.disabled && id('stats-upcoming-anki-copy').disabled);
  wait.resolve();
  await pending;
  assert.equal(id('stats-upcoming-anki-copy-status').textContent, messages.statsUpcomingAnkiCopied[0]);
  await timer(0).run();
  assert.equal(count.textContent, 'Weak words (1)');
  assert.ok(!button.disabled);
  assert.equal(writes.length, 1);
});

test('an old due timer is ignored after refresh or leaving Stats', async () => {
  const { clock, timer, options } = timedQueue();
  let loads = 0;
  const { id, count, writes } = await open({
    ...options, snapshot() { loads++; return options.snapshot(); },
  });
  const first = timer(13000);
  await id('stats-refresh').click();
  const second = timer(13000);
  assert.notEqual(first, second);
  clock.now += 13;
  await first.run();
  assert.equal(loads, 2);
  assert.equal(count.textContent, 'Weak words (0)');
  await id('stats-back').click();
  assert.equal(timer(13000), undefined);
  await second.run();
  assert.equal(loads, 2);
  assert.equal(writes.length, 0);
});

test('an expired weak receipt does not wait for an unrelated seven-day preview', async () => {
  const { clock, options } = timedQueue([{ ...sample, word: 'earlier' }]);
  const write = Promise.withResolvers(), preview = Promise.withResolvers();
  let loads = 0, finished = false;
  const { button, count, writes } = await open({
    ...options, tsv: () => header + 'earlier\tmeaning\t\n', copy: () => write.promise,
    review_upcoming_queue: () => ++loads === 1 ? [] : preview.promise,
  });
  const pending = button.click().then(() => { finished = true; });
  await flush();
  clock.now += 13;
  write.resolve();
  await flush();
  const finishedBeforePreview = finished;
  preview.resolve([]);
  await pending;
  assert.equal(finishedBeforePreview, true);
  assert.equal(count.textContent, 'Weak words (2)');
  assert.equal(writes.length, 1);
});

test('a click after sleeping through UTC midnight never silently copies a replacement queue', async () => {
  const clock = { now };
  const { button, count, status, reads, writes } = await open({
    clock, snapshot: () => clock.now === now ? queue : {
      as_of: clock.now, next_due: null, items: [sample, { word: 'new', stage: 1, due: now + 1 }],
    },
    tsv: () => note + 'new\tmeaning\t\n',
  });
  clock.now += 86400;
  await button.click();
  assert.equal(count.textContent, 'Weak words (2)');
  assert.equal(status.textContent, messages.statsWeakAnkiRefreshed[0]);
  assert.equal(writes.length, 0);
  assert.equal(reads.length, 0);
  await button.click();
  assert.equal(writes.length, 1);
});

test('the stats lock spans lookup and copy, including a delayed language preference', async () => {
  const config = Promise.withResolvers(), lookup = Promise.withResolvers(), write = Promise.withResolvers();
  const { id, button, status, count, reads, writes } = await open({
    get_config: () => config.promise, tsv: () => lookup.promise, copy: () => write.promise,
  });
  const others = ['today', 'overdue', 'overdue-anki', 'tomorrow', 'tomorrow-anki', 'upcoming-anki']
    .map(name => id('stats-' + name + '-copy'));
  assert.ok(others.every(el => !el.disabled));
  const pending = button.click();
  await flush();
  assert.ok(button.disabled && others.every(el => el.disabled));
  await button.onclick();
  await id('stats-upcoming-anki-copy').onclick();
  assert.equal(reads.length, 1);
  assert.equal(status.textContent, messages.statsWeakAnkiCopying[0]);
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(count.textContent, messages.statsWeakCount[2].replace('{count}', '1'));
  lookup.resolve(note);
  await flush();
  assert.equal(status.textContent, messages.statsWeakAnkiCopying[2]);
  assert.ok(button.disabled && others.every(el => el.disabled));
  write.resolve();
  await pending;
  assert.equal(status.textContent, messages.statsWeakAnkiCopied[2]);
  assert.ok(!button.disabled && others.every(el => !el.disabled));
  assert.deepEqual(writes, [{ text: note }]);
});

test('refresh or navigation invalidates the pending TSV before any clipboard write', async () => {
  for (const action of ['stats-refresh', 'stats-back']) {
    const lookup = Promise.withResolvers();
    const { id, button, writes } = await open({ tsv: () => lookup.promise });
    const pending = button.click();
    await flush();
    await id(action).click();
    lookup.resolve(note);
    await pending;
    assert.equal(writes.length, 0);
  }
});

test('a late success or failure cannot overwrite a newer receipt or unlock a newer export', async () => {
  for (const failed of [true, false]) {
    const old = Promise.withResolvers(), fresh = Promise.withResolvers();
    let calls = 0;
    const { id, button, status, writes } = await open({ copy: () => ++calls === 1 ? old.promise : fresh.promise });
    const first = button.click();
    await flush();
    await id('stats-refresh').click();
    const second = button.click();
    await flush();
    if (failed) old.reject(Error('old synthetic failure'));
    else old.resolve();
    await first;
    assert.ok(button.disabled && id('stats-upcoming-anki-copy').disabled);
    assert.equal(status.textContent, messages.statsWeakAnkiCopying[0]);
    fresh.resolve();
    await second;
    assert.equal(writes.length, 2);
    assert.equal(status.textContent, messages.statsWeakAnkiCopied[0]);
  }
});

test('a clipboard failure releases the lock for a deliberate retry', async () => {
  let failed = true;
  const { button, status, writes } = await open({ copy() { if (failed) throw Error('synthetic failure'); } });
  await button.click();
  assert.equal(status.textContent, messages.copyFailed[0]);
  assert.equal(button.disabled, false);
  failed = false;
  await button.click();
  assert.equal(writes.length, 2);
  assert.equal(status.textContent, messages.statsWeakAnkiCopied[0]);
});

function goalStats() {
  const recent_reviews = Array.from({ length: 7 }, (_, i) => ({
    date: new Date((now - (6 - i) * 86400) * 1000).toISOString().slice(0, 10), reviewed: 0,
  }));
  return { daily_goal: 10, current_streak: 0, today: { reviewed: 0 }, recent_reviews };
}

test('a new due word waits for the goal draft to close before refreshing the count', async () => {
  const { clock, timer, options } = timedQueue();
  const { id, count, button, writes } = await open({ ...options, stats: goalStats() });
  const wake = timer(13000);
  await id('stats-goal-edit').click();
  id('stats-goal-input').value = '25';
  assert.equal(timer(13000), undefined);
  clock.now += 13;
  await wake.run();
  assert.equal(id('stats-goal-input').value, '25');
  assert.ok(!id('stats-goal-editor').hidden && button.disabled);
  await id('stats-goal-cancel').click();
  await timer(0).run();
  assert.equal(count.textContent, 'Weak words (1)');
  assert.ok(!button.disabled);
  assert.equal(writes.length, 0);
});

test('editing the daily goal locks weak copy and closing it enables the action again', async () => {
  const { id, button, reads, writes } = await open({ stats: goalStats() });
  await id('stats-goal-edit').click();
  assert.ok(button.disabled);
  await button.onclick();
  assert.equal(reads.length + writes.length, 0);
  await id('stats-goal-cancel').click();
  assert.ok(!button.disabled);
  await button.click();
  assert.deepEqual(writes, [{ text: note }]);
});

test('UTC rollover during encoding and expiry during a clipboard write never replay the copy', async () => {
  for (const phase of ['tsv', 'copy']) {
    const clock = { now }, wait = Promise.withResolvers();
    const { button, count, status, writes } = await open({
      clock, [phase]: () => wait.promise,
      snapshot: () => clock.now === now ? { ...queue, next_due: now + 1 }
        : { as_of: clock.now, next_due: null, items: [sample, { word: 'new', stage: 1, due: now + 1 }] },
    });
    const pending = button.click();
    await flush();
    clock.now += phase === 'copy' ? 1 : 86400;
    wait.resolve(note);
    await pending;
    assert.equal(writes.length, phase === 'copy' ? 1 : 0);
    assert.equal(status.textContent, messages.statsWeakAnkiHint[0]);
    assert.equal(count.textContent, 'Weak words (2)');
  }
});
