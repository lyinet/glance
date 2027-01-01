const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const now = Date.UTC(2026, 11, 31, 12) / 1000;
const word = { word: 'sample', due: now, stage: 0 };
const queue = { as_of: now, next_due: null, items: [word] };
const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';

async function open({ ui_lang, clock = { now }, snapshot = () => queue, stats,
  meanings = () => ['meaning'], tsv = () => header + 'sample\tmeaning\t\n', copy, ...handlers } = {}) {
  const reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats() {
      const plan = snapshot(), due = plan?.items?.length ?? 0;
      return { total: 50, due, learning: 50 - due, archived: 0, mastered: 0,
        tags: {}, weak_queue: structuredClone(plan), ...stats };
    },
    review_upcoming_queue: () => [],
    review_weak_meanings(args) { reads.push(['markdown', structuredClone(args)]); return meanings(); },
    review_weak_anki_tsv(args) { reads.push(['anki', structuredClone(args)]); return tsv(); },
    copy(args) { writes.push(structuredClone(args)); return copy?.(); },
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return {
    ...app, reads, writes, count: app.id('stats-weak-count'),
    button: app.id('stats-weak-copy'), status: app.id('stats-weak-copy-status'),
    anki: app.id('stats-weak-anki-copy'), ankiStatus: app.id('stats-weak-anki-copy-status'),
  };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((ui_lang || 'default English') + ' · Markdown and Anki copy the same full ranking and count', async () => {
    const items = [
      { ...word, word: 'Zebra' }, { ...word, word: 'apple' },
      ...Array.from({ length: 32 }, (_, j) => ({ word: 'older' + j, stage: 3, due: now - 100 + j })),
    ];
    const plan = { ...queue, items, next_due: now + 20 };
    const answers = items.map(({ word }) => 'meaning ' + word);
    const text = header + items.map(({ word }, j) => word + '\t' + answers[j] + '\ttag\n').join('');
    const { button, anki, count, status, reads, writes } = await open({
      ui_lang, snapshot: () => plan, meanings: () => answers, tsv: () => text,
    });
    const title = messages.statsWeakCount[i].replace('{count}', '34');
    assert.equal(count.textContent, title);
    assert.equal(button.textContent, messages.statsCopyMarkdown[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-weak-copy stats-weak-count');
    assert.equal(button.getAttribute('aria-describedby'), 'stats-weak-copy-status');
    assert.equal(status.textContent, messages.statsWeakHint[i]);
    assert.ok(!button.disabled && !anki.disabled);
    assert.equal(reads.length + writes.length, 0);
    await button.click();
    assert.equal(status.textContent, messages.statsWeakCopied[i]);
    assert.deepEqual(writes, [{ text: '# ' + title + '\n\n' + items.map(({ word }, j) =>
      '- [ ] **' + word + '** — ' + answers[j] + '\n').join('') }]);
    await anki.click();
    assert.deepEqual(reads, [['markdown', { snapshot: plan }], ['anki', { snapshot: plan }]]);
    assert.deepEqual(writes[1], { text });
    assert.equal(status.textContent, messages.statsWeakHint[i]);
  });

  test((ui_lang || 'default English') + ' · empty and invalid queues block both formats', async () => {
    for (const total of [0, 5]) {
      const { button, anki, count, reads, writes } = await open({
        ui_lang, snapshot: () => ({ ...queue, items: [] }), stats: { total, learning: total },
      });
      assert.equal(count.textContent, messages.statsWeakCount[i].replace('{count}', '0'));
      assert.ok(button.disabled && anki.disabled);
      await button.onclick();
      assert.equal(reads.length + writes.length, 0);
    }
    const invalid = await open({ ui_lang, stats: { due: 2 } });
    assert.equal(invalid.count.textContent, '—');
    assert.ok(invalid.button.disabled && invalid.anki.disabled);
    await invalid.button.onclick();
    assert.equal(invalid.reads.length + invalid.writes.length, 0);
  });
}

test('one escaped checklist item per word, including a word without a meaning', async () => {
  const items = [{ ...word, word: '#[a]*|<b>\n&' }, word];
  const { button, writes } = await open({
    snapshot: () => ({ ...queue, items }),
    meanings: () => ['<tag>\t&\r\n- [x] _bad_\u2028next', '  '],
  });
  await button.click();
  assert.deepEqual(writes, [{ text: '# Weak words (2)\n\n' +
    '- [ ] **\\#\\[a\\]\\*\\|&lt;b&gt; &amp;** — &lt;tag&gt; &amp; \\- \\[x\\] \\_bad\\_ next\n' +
    '- [ ] **sample**\n' }]);
});

test('rejected or malformed replies invalidate both actions and clear any previous receipt', async () => {
  let reply;
  const { id, button, status, anki, ankiStatus, count, reads, writes } = await open({
    meanings() { if (reply === null) throw Error('synthetic stale snapshot'); return reply; },
  });
  await anki.click();
  assert.equal(ankiStatus.textContent, messages.statsWeakAnkiCopied[0]);
  for (reply of [null, 'wrong', [], ['extra', 'row'], [1], [null], [{}], Array(1)]) {
    await button.click();
    assert.equal(status.textContent, messages.statsWeakAnkiStale[0]);
    assert.ok(status.classList.contains('error'));
    assert.equal(ankiStatus.textContent, '');
    assert.equal(count.textContent, '—');
    assert.ok(button.disabled && anki.disabled);
    const n = reads.length;
    await button.onclick();
    await anki.onclick();
    assert.equal(reads.length, n);
    assert.equal(writes.length, 1);
    await id('stats-refresh').click();
  }
  reply = ['fresh'];
  await button.click();
  assert.equal(writes.length, 2);
  assert.match(writes[1].text, /fresh/);
  const other = await open({ tsv: () => '' });
  await other.anki.click();
  await other.button.onclick();
  assert.ok(other.button.disabled && other.anki.disabled);
  assert.equal(other.writes.length, 0);
  assert.equal(other.reads.length, 1);
});

test('only the latest format reports a successful clipboard write', async () => {
  const { button, anki, status, ankiStatus } = await open();
  await anki.click();
  assert.equal(ankiStatus.textContent, messages.statsWeakAnkiCopied[0]);
  await button.click();
  assert.equal(status.textContent, messages.statsWeakCopied[0]);
  assert.equal(ankiStatus.textContent, messages.statsWeakAnkiHint[0]);
});

test('clock rollback or the next due second before or during lookup prevents the write', async () => {
  for (const delta of [-1, 1]) for (const before of [true, false]) {
    const clock = { now }, wait = Promise.withResolvers();
    const { button, anki, reads, writes, count } = await open({
      clock, snapshot: () => ({ ...queue, next_due: now + 1 }), meanings: () => wait.promise,
    });
    if (before) clock.now += delta;
    const pending = button.click();
    await flush();
    clock.now = now + delta;
    wait.resolve(['late']);
    await pending;
    assert.equal(reads.length, before ? 0 : 1);
    assert.equal(writes.length, 0);
    assert.equal(count.textContent, '—');
    assert.ok(button.disabled && anki.disabled);
  }
});

test('UTC rollover refreshes the count without silently copying the replacement ranking', async () => {
  for (const before of [true, false]) {
    const clock = { now }, wait = Promise.withResolvers();
    const { button, count, reads, writes } = await open({
      clock, meanings: () => wait.promise, snapshot: () => clock.now === now ? queue
        : { ...queue, as_of: clock.now, items: [word, { ...word, word: 'new', due: clock.now }] },
    });
    if (before) clock.now += 86400;
    const pending = button.click();
    await flush();
    clock.now = now + 86400;
    wait.resolve(['late']);
    await pending;
    assert.equal(count.textContent, 'Weak words (2)');
    assert.equal(reads.length, before ? 0 : 1);
    assert.equal(writes.length, 0);
  }
});

test('refresh or navigation invalidates a pending Markdown lookup', async () => {
  for (const action of ['stats-refresh', 'stats-back']) {
    const wait = Promise.withResolvers();
    const { id, button, writes } = await open({ meanings: () => wait.promise });
    const pending = button.click();
    await flush();
    await id(action).click();
    wait.resolve(['late']);
    await pending;
    assert.equal(writes.length, 0);
  }
});

test('a late rejected Markdown lookup cannot invalidate a refreshed Anki export', async () => {
  const old = Promise.withResolvers(), fresh = Promise.withResolvers();
  const { id, button, anki, ankiStatus, count, writes } = await open({
    meanings: () => old.promise, tsv: () => fresh.promise,
  });
  const first = button.click();
  await flush();
  await id('stats-refresh').click();
  const second = anki.click();
  await flush();
  old.reject(Error('old schedule'));
  await first;
  assert.equal(count.textContent, 'Weak words (1)');
  assert.equal(ankiStatus.textContent, messages.statsWeakAnkiCopying[0]);
  assert.ok(button.disabled && anki.disabled);
  const text = header + 'sample\tmeaning\t\n';
  fresh.resolve(text);
  await second;
  assert.deepEqual(writes, [{ text }]);
  assert.ok(!button.disabled && !anki.disabled);
  assert.equal(ankiStatus.textContent, messages.statsWeakAnkiCopied[0]);
});

test('language changes relabel the count and receipt while the export lock spans lookup and write', async () => {
  const config = Promise.withResolvers(), lookup = Promise.withResolvers(), write = Promise.withResolvers();
  const { button, anki, status, count, reads, writes } = await open({
    get_config: () => config.promise, meanings: () => lookup.promise, copy: () => write.promise,
  });
  const pending = button.click();
  await flush();
  assert.equal(status.textContent, messages.statsWeakCopying[0]);
  assert.ok(button.disabled && anki.disabled);
  await anki.onclick();
  await button.onclick();
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.statsWeakCopying[2]);
  assert.equal(count.textContent, '薄弱詞（1）');
  lookup.resolve(['meaning']);
  await flush();
  assert.ok(button.disabled && anki.disabled);
  assert.equal(reads.length, 1);
  assert.deepEqual(writes, [{ text: '# 薄弱詞（1）\n\n- [ ] **sample** — meaning\n' }]);
  write.resolve();
  await pending;
  assert.equal(status.textContent, messages.statsWeakCopied[2]);
  assert.ok(!button.disabled && !anki.disabled);
});

test('clipboard failure permits retry, expiry during the retry refreshes without a duplicate write', async () => {
  const clock = { now }, wait = Promise.withResolvers();
  let fail = true;
  const { button, anki, count, status, writes } = await open({
    clock, snapshot: () => clock.now === now ? { ...queue, next_due: now + 1 }
      : { ...queue, as_of: clock.now, items: [word, { ...word, word: 'new', due: clock.now }] },
    copy() { if (fail) throw Error('synthetic failure'); return wait.promise; },
  });
  await button.click();
  assert.equal(status.textContent, messages.copyFailed[0]);
  assert.ok(!button.disabled && !anki.disabled);
  fail = false;
  const pending = button.click();
  await flush();
  clock.now++;
  wait.resolve();
  await pending;
  assert.equal(count.textContent, 'Weak words (2)');
  assert.equal(writes.length, 2);
  assert.equal(status.textContent, messages.statsWeakHint[0]);
});

test('both disabled buttons describe the same localized reason and regain their own hints after refresh', async () => {
  for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    let plan = { ...queue, items: [] };
    const { id, button, anki, writes } = await open({
      ui_lang, snapshot: () => plan, meanings: () => null, tsv: () => '',
    });
    const reason = el => id(el.getAttribute('aria-describedby')).textContent;
    const checkBoth = expected => {
      assert.ok(button.disabled && anki.disabled);
      assert.equal(reason(button), expected);
      assert.equal(reason(anki), expected);
    };
    checkBoth(messages.statsWeakAnkiEmpty[i]);
    plan = null;
    await id('stats-refresh').click();
    checkBoth(messages.statsWeakAnkiStale[i]);
    plan = queue;
    for (const action of [button, anki]) {
      await id('stats-refresh').click();
      assert.equal(reason(button), messages.statsWeakHint[i]);
      assert.equal(reason(anki), messages.statsWeakAnkiHint[i]);
      await action.click();
      checkBoth(messages.statsWeakAnkiStale[i]);
    }
    assert.equal(writes.length, 0);
  }
});

test('a missing row, invisible word or mastered stage never produces an empty checklist item', async () => {
  let items;
  const { id, button, anki, count, writes, reads } = await open({ snapshot: () => ({ ...queue, items }) });
  for (items of [Array(1), [{ ...word, word: '\x00 \x7f\t\u0085' }],
    [{ ...word, word: '\ufeff' }], [{ ...word, stage: 8 }]]) {
    await id('stats-refresh').click();
    await button.onclick();
    await anki.onclick();
    assert.equal(reads.length, 0);
    assert.equal(writes.length, 0);
    assert.equal(count.textContent, '—');
    assert.ok(button.disabled && anki.disabled);
  }
});

test('a Stats read crossing the next due second catches up once, even from zero', async () => {
  for (const initial of [[], [word]]) {
    const clock = { now };
    let loads = 0;
    const late = { ...queue, next_due: now + 1, items: initial };
    const fresh = { ...queue, as_of: now + 1, items: [...initial, { ...word, word: 'arrived', due: now + 1 }] };
    const { count, button, anki, reads, writes } = await open({
      clock, snapshot() { clock.now = now + 1; return ++loads === 1 ? late : fresh; },
      meanings: () => fresh.items.map(() => ''),
    });
    assert.equal(loads, 2);
    assert.equal(count.textContent, 'Weak words (' + fresh.items.length + ')');
    assert.ok(!button.disabled && !anki.disabled);
    assert.equal(writes.length + reads.length, 0);
    await button.click();
    assert.deepEqual(reads, [['markdown', { snapshot: fresh }]]);
    assert.equal(writes.length, 1);
    assert.match(writes[0].text, /arrived/);
  }
});

test('a second delayed Stats snapshot stays disabled without a retry loop', async () => {
  const clock = { now };
  let loads = 0;
  const { count, button, anki, reads, writes } = await open({
    clock, snapshot() {
      loads++;
      const at = clock.now++;
      return { ...queue, as_of: at, next_due: at + 1 };
    },
  });
  assert.equal(loads, 2);
  assert.equal(count.textContent, '—');
  assert.ok(button.disabled && anki.disabled);
  await button.onclick();
  assert.equal(reads.length + writes.length, 0);
});

test('a manual refresh supersedes a delayed catch-up and keeps the fresh zero count', async () => {
  const clock = { now }, delayed = Promise.withResolvers();
  const stats = plan => ({ total: 1, due: plan.items.length, learning: 1 - plan.items.length,
    mastered: 0, archived: 0, tags: {}, weak_queue: plan });
  let loads = 0;
  const { id, count, button, anki, reads, writes } = await open({
    clock, vocabulary_stats() {
      loads++;
      if (loads === 1) return stats(queue);
      if (loads === 2) {
        clock.now++;
        return stats({ ...queue, next_due: clock.now });
      }
      if (loads === 3) return delayed.promise;
      return stats({ ...queue, as_of: clock.now, items: [] });
    },
  });
  const old = id('stats-refresh').click();
  await flush();
  assert.equal(loads, 3);
  assert.ok(button.disabled && anki.disabled);
  await button.onclick();
  await id('stats-refresh').click();
  delayed.resolve(stats({ ...queue, as_of: clock.now }));
  await old;
  assert.equal(loads, 4);
  assert.equal(count.textContent, 'Weak words (0)');
  assert.ok(button.disabled && anki.disabled);
  await button.onclick();
  assert.equal(reads.length + writes.length, 0);
});

test('a late Markdown clipboard receipt cannot restore an emptied queue or duplicate a write', async () => {
  for (const failed of [false, true]) {
    const write = Promise.withResolvers();
    let plan = queue;
    const { id, button, anki, count, reads, writes, status } = await open({
      snapshot: () => plan, copy: () => write.promise,
    });
    const first = button.click();
    await flush();
    await button.onclick();
    await anki.onclick();
    plan = { ...queue, items: [] };
    await id('stats-refresh').click();
    if (failed) write.reject(Error('obsolete receipt'));
    else write.resolve();
    await first;
    await button.onclick();
    assert.ok(button.disabled && anki.disabled);
    assert.equal(count.textContent, 'Weak words (0)');
    assert.equal(status.textContent, '');
    assert.equal(reads.length, 1);
    assert.equal(writes.length, 1);
  }
});
