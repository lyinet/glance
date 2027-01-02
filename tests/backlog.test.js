// Synthetic schedules only. Run the actual Stats handlers in the offline DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush, read } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const now = Date.UTC(2026, 11, 31, 23, 59);
const date = i => new Date(now + i * 86400000).toISOString().slice(0, 10);
const fmt = (k, i, args) => messages[k][i].replace(/\{(\w+)\}/g, (_, key) => args[key]);
const data = (due = 9, backlog_undo = null) => ({
  total: 13, archived: 0, mastered: 0, due, learning: 13 - due, daily_goal: 5, tags: {}, backlog_undo,
});
const receipt = { id: 'demo-1', restore: 4, protected: 0 };
function plan() {
  return {
    id: receipt.id, ready: 9, limit: 5, moved: 4,
    days: [5, 0, 1, 1, 1, 1].map((batch, i) => ({
      date: date(i), batch, before: [10, 3, 0, 0, 0, 0][i], after: [6, 3, 1, 1, 1, 1][i],
      high: i === 0 ? 2 : 0, examples: ['<word>', 'second', 'third'].slice(0, batch),
    })),
  };
}

async function open(ui_lang, handlers = {}, clock = () => now) {
  const writes = [], reads = [], discards = [];
  let current = data();
  const page = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats: () => current,
    preview_backlog: args => { reads.push({ ...args }); return plan(); },
    discard_backlog: args => discards.push(args.id),
    apply_backlog: args => { writes.push({ ...args }); current = data(5, receipt); return 4; },
    undo_backlog: args => { writes.push({ ...args }); current = data(); return receipt; },
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return clock(); } } });
  await page.emit('open-lexicon');
  await page.id('lex-stats-open').click();
  const input = (id, value) => { const el = page.id(id); el.value = value; el.oninput(); };
  return { ...page, writes, reads, discards, input };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((lang || 'default English') + ' · backlog preview shows actual load, confirms once, refreshes and undoes', async () => {
    const { id, writes, reads, discards, locale, document } = await open(lang);
    assert.equal(locale(), lang || 'en');
    assert.equal(id('stats-backlog').hidden, false);
    assert.equal(id('backlog-title').textContent, messages.backlogTitle[i]);
    assert.equal(id('backlog-status').textContent, fmt('backlogReady', i, plan()));
    assert.equal(id('backlog-limit').value, '5');
    await id('backlog-confirm').click();
    await id('backlog-preview').click();
    assert.deepEqual(reads, [{ limit: 5, days: 5 }]);
    assert.deepEqual(writes, []);
    assert.equal(id('backlog-summary').textContent, fmt('backlogSummary', i, { limit: 5, moved: 4, goal: 5, over: 1 }));
    assert.equal(id('backlog-preview').getAttribute('aria-expanded'), 'true');
    assert.equal(document.activeElement, id('backlog-cancel'));
    const days = id('backlog-rows').children;
    assert.equal(days.length, 6);
    assert.ok(days[0].textContent.includes('<word>'));
    assert.ok(days[0].classList.contains('over'));
    assert.equal(days[1].firstElementChild.firstElementChild.getAttribute('datetime'), '2027-01-01');
    assert.deepEqual(days[0].children.slice(1).map(c => c.textContent), ['10', '5', '2', '6']);
    const saving = id('backlog-confirm').click();
    await id('backlog-confirm').click();
    await saving;
    assert.deepEqual(writes, [{ id: receipt.id }]);
    assert.equal(id('stats-due').textContent, '5');
    assert.equal(id('backlog-outcome').textContent, fmt('backlogSaved', i, plan()));
    assert.equal(id('backlog-impact').textContent, fmt('backlogImpact', i, receipt));
    assert.equal(id('backlog-undo').disabled, false);
    await id('backlog-undo').click();
    assert.deepEqual(writes[1], { id: receipt.id, expected: 4 });
    assert.equal(id('backlog-outcome').textContent, fmt('backlogUndone', i, receipt));
    assert.equal(id('backlog-history').hidden, true);
    assert.equal(id('stats-due').textContent, '9');
    assert.deepEqual(discards, []);
  });
}

test('backlog handles empty, exactly at threshold, invalid settings and no eligible words after restart', async () => {
  let stats = { ...data(0), total: 0, learning: 0 };
  const { id, input, writes, reads } = await open('zh-CN', { vocabulary_stats: () => stats });
  assert.equal(id('backlog-status').textContent, messages.backlogEmpty[1]);
  assert.equal(id('backlog-fields').hidden, true);
  stats = data(5, { id: 'old', restore: 0, protected: 3 });
  await id('stats-refresh').click();
  assert.equal(id('backlog-status').textContent, fmt('backlogWithin', 1, { ready: 5, limit: 5 }));
  assert.equal(id('backlog-undo').disabled, true);
  assert.equal(id('backlog-preview').disabled, true);
  for (const value of ['0', '1.5', '', '1000', 'invalid']) {
    input('backlog-limit', value);
    assert.equal(id('backlog-status').textContent, messages.backlogInvalid[1]);
    await id('backlog-preview').click();
  }
  input('backlog-limit', '4');
  for (const value of ['1', '15', '2.1']) {
    input('backlog-horizon', value);
    assert.equal(id('backlog-horizon').getAttribute('aria-invalid'), 'true');
    assert.equal(id('backlog-preview').disabled, true);
  }
  input('backlog-horizon', '14');
  assert.equal(id('backlog-preview').disabled, false);
  assert.deepEqual([writes, reads], [[], []]);
});

test('backlog invalidates previews on edits, Escape, navigation, late IPC and UTC rollover', async () => {
  let resolve, time = now;
  const { id, keydown, input, discards, writes } = await open('en', {
    preview_backlog: () => new Promise(done => { resolve = done; }),
  }, () => time);
  const load = async n => {
    const task = id('backlog-preview').click();
    resolve({ ...plan(), id: 'p' + n });
    await task;
  };
  await load(1);
  keydown('Escape');
  assert.equal(id('view-stats').hidden, false);
  assert.equal(id('backlog-plan').hidden, true);
  await load(2);
  input('backlog-limit', '6');
  assert.equal(id('backlog-confirm').disabled, true);
  input('backlog-limit', '5');
  const late = id('backlog-preview').click();
  input('backlog-horizon', '4');
  resolve({ ...plan(), id: 'p3' });
  await late;
  assert.equal(id('backlog-plan').hidden, true);
  input('backlog-horizon', '5');
  await load(4);
  time += 60000;
  await id('backlog-confirm').click();
  assert.equal(id('backlog-status').textContent, messages.backlogChanged[0]);
  time = now;
  await id('stats-refresh').click();
  const leaving = id('backlog-preview').click();
  await id('stats-back').click();
  resolve({ ...plan(), id: 'p5' });
  await leaving;
  assert.deepEqual(discards, ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.deepEqual(writes, []);
});

test('backlog rejects malformed schedules and handles a failed preview, save, undo and stale retry', async () => {
  let reply = null, reason = 'save', attempts = 0;
  const { id, writes } = await open('zh-TW', {
    vocabulary_stats: () => data(9, receipt),
    preview_backlog: () => { if (!reply) throw Error(); return reply; },
    apply_backlog: () => { attempts++; throw reason; },
    undo_backlog: () => { throw reason; },
  });
  for (const mutate of [null, p => p.days.pop(), p => p.days[2].after++,
    p => p.days[0].examples.pop(), p => p.days[2].high++, p => p.days[0].date = date(-1),
    p => p.days[0].batch++, p => p.moved++, p => p.id = '']) {
    reply = mutate ? plan() : null;
    if (mutate) mutate(reply);
    await id('backlog-preview').click();
    assert.equal(id('backlog-confirm').disabled, true);
    assert.equal(id('backlog-status').textContent, messages.backlogError[2]);
  }
  assert.deepEqual(writes, []);
  reply = plan();
  await id('backlog-preview').click();
  assert.equal(id('backlog-replace').hidden, false);
  await id('backlog-confirm').click();
  assert.equal(id('backlog-status').textContent, messages.backlogSaveError[2]);
  await id('backlog-undo').click();
  assert.equal(id('backlog-status').textContent, messages.backlogSaveError[2]);
  reason = 'stale';
  await id('backlog-preview').click();
  await id('backlog-confirm').click();
  assert.equal(attempts, 2);
  assert.equal(id('backlog-status').textContent, messages.backlogChanged[2]);
  assert.equal(id('backlog-preview').disabled, true);
  await id('stats-refresh').click();
  assert.equal(id('backlog-preview').disabled, false);
});

test('backlog language changes preserve approval and a late successful write never reopens Stats', async () => {
  let finish;
  const { id, window, reads } = await open('en', {
    apply_backlog: () => new Promise(done => { finish = done; }),
  });
  await id('backlog-preview').click();
  window.applyLanguage('zh-TW');
  assert.equal(id('backlog-summary').textContent, fmt('backlogSummary', 2, { limit: 5, moved: 4, goal: 5, over: 1 }));
  assert.equal(reads.length, 1);
  const saving = id('backlog-confirm').click();
  await id('stats-back').click();
  finish(4);
  await saving;
  await flush();
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(id('backlog-outcome').hidden, true);
});

test('backlog catalog covers all dynamic and static labels with English fallbacks', () => {
  const keys = new Set();
  for (const [, name, value] of read('index.html').matchAll(/data-i18n="(backlog\w+)"[^>]*>([^<]+)</g)) {
    assert.equal(messages[name][0], value);
    keys.add(name);
  }
  for (const [, key] of read('lib/backlog.js').matchAll(/msg\('(backlog\w+)'/g)) keys.add(key);
  assert.deepEqual([...keys].sort(), Object.keys(messages).filter(key => key.startsWith('backlog')).sort());
});
