const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

process.env.TZ = 'America/Denver';
const midnight = Date.UTC(2026, 2, 8, 7) / 1000;
const next = Date.UTC(2026, 2, 9, 6) / 1000;
const end = Date.UTC(2026, 2, 15, 6) / 1000;
const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';
const note = header + 'sample\tmeaning\ttag\n';

async function open({ ui_lang, total = 50, clock = { now: midnight - 1 }, browser,
  preview = ({ start }) => [['sample', start]], tsv = () => note, copy, ...handlers } = {}) {
  const ranges = [], reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats: () => ({ total, due: 0, mastered: 0, learning: total, archived: 0, tags: {} }),
    review_upcoming_queue(args) { ranges.push(structuredClone(args)); return preview(args); },
    review_upcoming_anki_tsv(args) { reads.push(structuredClone(args)); return tsv(args); },
    copy(args) { writes.push(structuredClone(args)); return copy?.(); },
    ...handlers,
  }, undefined, undefined, { ...browser, Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return {
    ...app, ranges, reads, writes, count: app.id('stats-upcoming-count'),
    button: app.id('stats-upcoming-anki-copy'), status: app.id('stats-upcoming-anki-copy-status'),
  };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((ui_lang || 'default English') + ' · shows the exact count and copies seven local dates in due-second order', async () => {
    const text = header + '&#35;first\t&lt;x&gt;<br>Example.\ttwo_words 茶\na\t\t\nb\t\t\nlast\tmeaning\ttag\n';
    const { id, button, count, status, ranges, reads, writes } = await open({
      ui_lang, preview: () => [['last', end - 1], ['b', midnight + 1], ['#first', midnight], ['a', midnight + 1]],
      tsv: () => text,
    });
    assert.deepEqual(ranges, [{ start: midnight, end }]);
    assert.equal(end - midnight, 167 * 3600);
    assert.equal(id('stats-upcoming').hidden, false);
    assert.equal(id('stats-upcoming-title').textContent, messages.statsUpcoming[i]);
    assert.equal(button.textContent, messages.statsCopyAnki[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-upcoming-anki-copy stats-upcoming-title');
    assert.equal(button.getAttribute('aria-describedby'), 'stats-upcoming-count stats-upcoming-anki-copy-status');
    assert.equal(count.textContent, messages.statsUpcomingCount[i].replace('{count}', '4'));
    assert.equal(status.textContent, messages.statsUpcomingAnkiHint[i]);
    assert.equal(reads.length + writes.length, 0);
    await button.click();
    assert.deepEqual(reads, [{
      start: midnight, end, words: ['#first', 'a', 'b', 'last'], due: [midnight, midnight + 1, midnight + 1, end - 1],
    }]);
    assert.deepEqual(writes, [{ text }]);
    assert.equal(status.textContent, messages.statsUpcomingAnkiCopied[i]);
    assert.equal(id('stats-tomorrow-anki-copy-status').textContent, messages.statsTomorrowAnkiHint[i]);
  });

  test((ui_lang || 'default English') + ' · zero matching words never touches the clipboard', async () => {
    for (const total of [0, 4]) {
      const { count, button, status, ranges, reads, writes } = await open({ ui_lang, total, preview: () => [] });
      assert.equal(count.textContent, messages.statsUpcomingCount[i].replace('{count}', '0'));
      assert.equal(status.textContent, messages.statsUpcomingEmpty[i]);
      assert.ok(button.disabled);
      await button.onclick();
      assert.equal(ranges.length, total ? 1 : 0);
      assert.equal(reads.length + writes.length, 0);
    }
  });
}

test('the repeated hour stays chronological and the queue spans all pages of a 169-hour week', async () => {
  const start = Date.UTC(2026, 10, 1, 6) / 1000, end = Date.UTC(2026, 10, 8, 7) / 1000;
  const rows = Array.from({ length: 40 }, (_, i) => ['word-' + i, start + 6600 + i * 60]);
  rows.push(['last', end - 1]);
  const text = header + rows.map(([word]) => word + '\t\t\n').join('');
  const { count, button, ranges, reads, writes } = await open({
    clock: { now: start - 1 }, preview: () => rows.slice().reverse(), tsv: () => text,
  });
  assert.equal(end - start, 169 * 3600);
  assert.deepEqual(ranges, [{ start, end }]);
  assert.equal(count.textContent, '41 due');
  await button.click();
  assert.deepEqual(reads[0].words, rows.map(([word]) => word));
  assert.deepEqual(reads[0].due, rows.map(([, due]) => due));
  assert.deepEqual(writes, [{ text }]);
});

test('east of UTC the local year rolls over before the UTC date', async t => {
  const previous = process.env.TZ;
  process.env.TZ = 'Asia/Taipei';
  t.after(() => { process.env.TZ = previous; });
  const start = Date.UTC(2026, 11, 31, 16) / 1000;
  const { ranges, button, writes } = await open({ clock: { now: start - 1 } });
  assert.deepEqual(ranges, [{ start, end: Date.UTC(2027, 0, 7, 16) / 1000 }]);
  await button.click();
  assert.equal(writes.length, 1);
});

test('a rejected, duplicate, out-of-window or malformed preview is stale, not empty', async () => {
  let reply;
  const { id, button, count, status, reads, writes } = await open({
    total: 2, preview() { if (!reply) throw Error('synthetic read failure'); return reply; },
  });
  for (reply of [null, {}, [null], [[' ', midnight]], [['early', midnight - 1]], [['late', end]],
    [['bad', midnight + 0.1]], [['x', midnight], ['x', next]], [['a', midnight], ['b', next], ['c', next]]]) {
    await id('stats-refresh').click();
    assert.ok(button.disabled && status.classList.contains('error'));
    assert.equal(count.textContent, '—');
    assert.equal(status.textContent, messages.statsUpcomingAnkiStale[0]);
    await button.onclick();
  }
  assert.equal(reads.length + writes.length, 0);
  reply = [['sample', midnight]];
  await id('stats-refresh').click();
  assert.equal(count.textContent, '1 due');
  assert.ok(!button.disabled && !status.classList.contains('error'));
});

test('stale native snapshots or malformed Anki rows block copying until Refresh', async () => {
  let reply;
  const { id, button, count, status, writes } = await open({
    tsv() { if (!reply) throw Error('synthetic schedule change'); return reply; },
  });
  for (reply of [null, header, note + 'extra\t\t\n', header + 'x\tbad\n', header + '\tback\ttag\n',
    header + '#deck:bad\tback\ttag\n', note.replace('tab', 'comma'), note.replace('meaning', 'bad\rrow')]) {
    await id('stats-refresh').click();
    await button.click();
    assert.ok(button.disabled && status.classList.contains('error'));
    assert.equal(status.textContent, messages.statsUpcomingAnkiStale[0]);
    assert.equal(count.textContent, '—');
    assert.equal(writes.length, 0);
  }
});

test('a late preview cannot replace a newer count, or enable copying after leaving Stats', async () => {
  for (const leave of [false, true]) {
    const old = Promise.withResolvers();
    let loads = 0;
    const { id, button, status, count, writes } = await open({
      preview: () => ++loads === 2 ? old.promise : [['sample', midnight]],
    });
    const pending = id('stats-refresh').click();
    await flush();
    assert.equal(count.textContent, '—');
    assert.equal(status.textContent, messages.statsUpcomingLoading[0]);
    assert.ok(button.disabled);
    if (leave) await id('stats-back').click();
    else await id('stats-refresh').click();
    old.resolve([]);
    await pending;
    assert.equal(count.textContent, leave ? '—' : '1 due');
    assert.equal(button.disabled, leave);
    assert.equal(writes.length, 0);
  }
});

test('all stats exports share the lock across TSV and clipboard reads, including a language switch', async () => {
  const config = Promise.withResolvers(), lookup = Promise.withResolvers(), write = Promise.withResolvers();
  const { id, button, status, count, reads, writes } = await open({
    get_config: () => config.promise, tsv: () => lookup.promise, copy: () => write.promise,
  });
  const others = ['today', 'overdue', 'overdue-anki', 'tomorrow', 'tomorrow-anki', 'forecast'].map(name => id('stats-' + name + '-copy'));
  const pending = button.click();
  await flush();
  assert.ok(button.disabled && others.every(el => el.disabled));
  await button.onclick();
  assert.equal(reads.length, 1);
  assert.equal(status.textContent, messages.statsUpcomingAnkiCopying[0]);
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(count.textContent, '1 個詞');
  lookup.resolve(note);
  await flush();
  assert.equal(status.textContent, messages.statsUpcomingAnkiCopying[2]);
  assert.ok(button.disabled && others.every(el => el.disabled));
  write.resolve();
  await pending;
  assert.equal(status.textContent, messages.statsUpcomingAnkiCopied[2]);
  assert.ok(!button.disabled && !id('stats-tomorrow-copy').disabled);
  assert.deepEqual(writes, [{ text: note }]);
});

test('refresh and navigation discard a pending TSV without a write', async () => {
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

test('late clipboard success and failure cannot overwrite or unlock the newer export', async () => {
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
    assert.ok(button.disabled);
    assert.equal(status.textContent, messages.statsUpcomingAnkiCopying[0]);
    fresh.resolve();
    await second;
    assert.equal(writes.length, 2);
    assert.equal(status.textContent, messages.statsUpcomingAnkiCopied[0]);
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
  assert.equal(status.textContent, messages.statsUpcomingAnkiCopied[0]);
});

test('UTC and local midnight invalidate a pending TSV or receipt without replaying a write', async () => {
  for (const boundary of [midnight, Date.UTC(2026, 2, 8) / 1000]) {
    for (const stage of ['tsv', 'copy']) {
      const clock = { now: boundary - 1 }, wait = Promise.withResolvers();
      const { button, status, ranges, writes } = await open({ clock, [stage]: () => wait.promise });
      const pending = button.click();
      await flush();
      clock.now = boundary;
      wait.resolve(note);
      await pending;
      assert.equal(writes.length, stage === 'copy' ? 1 : 0);
      assert.equal(ranges.length, 2);
      assert.equal(status.textContent, messages.statsUpcomingAnkiHint[0]);
    }
  }
});

test('local midnight refreshes a zero count and a click after sleep uses the new dates', async () => {
  for (const slept of [false, true]) {
    const clock = { now: midnight - 1 }, timers = [];
    const { button, count, reads, ranges, writes } = await open({
      clock, preview: ({ start }) => !slept && start === midnight ? [] : [['sample', start]],
      browser: { setTimeout(run, delay) { timers.push({ run, delay }); return timers.length; } },
    });
    const timer = timers.find(job => job.delay === 1000);
    assert.equal(button.disabled, !slept);
    clock.now = midnight;
    if (!slept) { timer.run(); await flush(); }
    await button.click();
    if (slept) { timer.run(); await flush(); }
    assert.equal(ranges.length, 2);
    assert.equal(count.textContent, '1 due');
    assert.deepEqual(reads, [{ start: next, end: end + 86400, words: ['sample'], due: [next] }]);
    assert.deepEqual(writes, [{ text: note }]);
  }
});

test('midnight during lookup keeps an open goal draft and its export lock intact', async () => {
  const clock = { now: midnight - 1 }, lookup = Promise.withResolvers();
  const recent_reviews = Array.from({ length: 7 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10), reviewed: 0,
  }));
  const { id, button, reads, writes } = await open({
    clock, tsv: () => lookup.promise,
    vocabulary_stats: () => ({
      total: 1, due: 0, mastered: 0, learning: 1, archived: 0, tags: {},
      daily_goal: 10, current_streak: 0, today: { reviewed: 0 }, recent_reviews,
    }),
  });
  const pending = button.click();
  await flush();
  await id('stats-goal-edit').click();
  id('stats-goal-input').value = '23';
  clock.now = midnight;
  lookup.resolve(note);
  await pending;
  assert.equal(id('stats-goal-editor').hidden, false);
  assert.equal(id('stats-goal-input').value, '23');
  assert.ok(button.disabled);
  await button.onclick();
  assert.equal(reads.length, 1);
  assert.equal(writes.length, 0);
  await id('stats-goal-cancel').click();
  assert.equal(button.disabled, false);
});

test('a slow 7-day preview cannot stall another export after sleep across UTC midnight', async () => {
  const clock = { now: Date.UTC(2026, 2, 8) / 1000 - 1 };
  const slow = Promise.withResolvers(), writing = Promise.withResolvers();
  let calls = 0;
  const { id, button, count, writes } = await open({
    clock, preview: () => ++calls === 1 ? [['sample', midnight]] : slow.promise,
    lexicon_list: () => [{ word: 'tomorrow', stage: 0, due: midnight }],
    copy: () => writing.promise,
  });
  clock.now++;
  const pending = id('stats-tomorrow-copy').click();
  await flush();
  assert.ok(button.disabled);
  assert.equal(count.textContent, '—');
  assert.equal(writes.length, 1);
  assert.match(writes[0].text, /tomorrow/);
  slow.resolve([['sample', midnight]]);
  await flush();
  assert.equal(count.textContent, '1 due');
  assert.ok(button.disabled);
  writing.resolve();
  await pending;
  assert.equal(button.disabled, false);
});

test('after sleep, the export lock covers the new seven-day count and releases on empty or failed reads', async () => {
  for (const outcome of ['ready', 'empty', 'failed']) {
    const clock = { now: midnight - 1 }, wait = Promise.withResolvers();
    const { id, button, count, status, reads, writes } = await open({
      clock, preview: ({ start }) => start === midnight ? [['sample', start]] : wait.promise,
      lexicon_list: () => [{ word: 'other', stage: 0, due: next }],
    });
    clock.now = midnight;
    const pending = button.click();
    await flush();
    const other = id('stats-tomorrow-copy');
    const locked = other.disabled;
    await other.onclick();
    if (outcome === 'failed') wait.reject(Error('synthetic read failure'));
    else wait.resolve(outcome === 'empty' ? [] : [['sample', next]]);
    await pending;
    const ready = outcome === 'ready';
    assert.deepEqual(writes, ready ? [{ text: note }] : []);
    assert.equal(locked, true);
    assert.equal(other.disabled, false);
    assert.equal(button.disabled, !ready);
    assert.equal(reads.length, ready ? 1 : 0);
    assert.equal(count.textContent, ready ? '1 due' : outcome === 'empty' ? '0 due' : '—');
    assert.equal(status.textContent, ready ? messages.statsUpcomingAnkiCopied[0] :
      outcome === 'empty' ? messages.statsUpcomingEmpty[0] : messages.statsUpcomingAnkiStale[0]);
  }
});

test('a superseded wake-up count cannot unlock a newer clipboard write', async () => {
  const clock = { now: midnight - 1 }, preview = Promise.withResolvers(), writing = Promise.withResolvers();
  let calls = 0;
  const { id, button, status, writes } = await open({
    clock, preview: ({ start }) => ++calls === 2 ? preview.promise : [['sample', start]],
    copy: () => writing.promise,
  });
  clock.now = midnight;
  const old = button.click();
  await flush();
  await id('stats-refresh').click();
  const fresh = button.click();
  await flush();
  preview.resolve([['sample', next]]);
  await old;
  assert.ok(button.disabled && id('stats-tomorrow-copy').disabled);
  assert.equal(status.textContent, messages.statsUpcomingAnkiCopying[0]);
  writing.resolve();
  await fresh;
  assert.deepEqual(writes, [{ text: note }]);
});

test('when the stats read spans local midnight, a delayed timer cannot erase the new-day receipt', async () => {
  const clock = { now: midnight - 1 }, delayed = [];
  const { button, status, ranges, writes } = await open({
    clock, vocabulary_stats() {
      clock.now = midnight;
      return { total: 1, due: 0, mastered: 0, learning: 1, archived: 0, tags: {} };
    },
    browser: { setTimeout(run, delay) { if (delay === 0) delayed.push(run); return delayed.length; } },
  });
  await button.click();
  for (const run of delayed.slice()) run();
  await flush();
  assert.deepEqual(writes, [{ text: note }]);
  assert.deepEqual(ranges, [{ start: next, end: end + 86400 }]);
  assert.equal(status.textContent, messages.statsUpcomingAnkiCopied[0]);
});

test('a time zone change can move only the far midnight during TSV lookup or a pending receipt', async t => {
  const original = process.env.TZ;
  t.after(() => { process.env.TZ = original; });
  for (const stage of ['tsv', 'copy']) {
    process.env.TZ = 'America/Denver';
    const wait = Promise.withResolvers();
    const { button, status, ranges, count, writes } = await open({
      preview: range => range.end === end ? [['sample', midnight]] : [['sample', midnight], ['later', end]],
      [stage]: () => wait.promise,
    });
    const pending = button.click();
    await flush();
    // Both zones are UTC−7 today. Only Denver changes its offset tomorrow.
    process.env.TZ = 'America/Phoenix';
    wait.resolve(note);
    await pending;
    assert.equal(writes.length, stage === 'copy' ? 1 : 0);
    assert.deepEqual(ranges, [{ start: midnight, end }, { start: midnight, end: end + 3600 }]);
    assert.equal(count.textContent, '2 due');
    assert.equal(status.textContent, messages.statsUpcomingAnkiHint[0]);
  }
});
