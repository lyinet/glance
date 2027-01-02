// Synthetic 07:00 local clock. Native scheduling boundaries are covered by review_reminder/tests.rs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const now = Date.UTC(2024, 1, 28, 12);
const defaults = { enabled: false, minute: 540, quiet: true, quiet_start: 1320, quiet_end: 420, threshold: 5 };
const message = (key, i, args) => messages[key][i].replace(/\{(\w+)\}/g, (_, name) => args[name]);

async function open(ui_lang, handlers = {}) {
  let plan = { ...defaults }, goal = 15;
  const writes = [];
  const view = (p, status) => ({ plan: structuredClone(p), due: 2, goal, local_date: '2024-02-28',
    effective_minute: p.quiet && p.minute < p.quiet_end ? p.quiet_end : p.minute,
    status: status ?? (!p.enabled ? 'off' : p.minute > 420 ? 'waiting' : p.threshold > 2 ? 'below' : 'ready') });
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    review_goal_forecast: () => ({
      minutes: 5, seconds_per_review: 9, capacity: 33, current_goal: goal, suggested_goal: 29,
      today_reviewed: 0, overdue: 0,
      days: Array.from({ length: 14 }, (_, i) => ({
        date: new Date(now + i * 86400000).toISOString().slice(0, 10), due: [3, 29][i] ?? 0,
        high_risk: 0, current_backlog: i === 1 ? 29 - goal : 0, suggested_backlog: 0,
      })),
    }),
    apply_review_goal: () => ({ daily_goal: goal = 29 }),
    review_reminder: ({ draft }) => view(draft ?? plan),
    save_review_reminder: args => {
      plan = structuredClone(args.plan);
      writes.push(plan);
      return view(plan);
    },
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return now; } } });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-planner').click();
  const toggle = id('planner-reminder');
  await toggle.click();
  const get = key => id('reminder-' + key);
  const edit = (key, value) => {
    get(key)[typeof value === 'boolean' ? 'checked' : 'value'] = value;
    return get(key).oninput();
  };
  const matches = () => id('planner-days').children.filter(row => row.classList.contains('reminder-match')).length;
  return { ...app, toggle, get, edit, matches, writes, view };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('review reminders · ' + (lang ?? 'default English') + ' · quiet hours, live threshold, saved plan and forecast goal', async () => {
    const { id, get, edit, matches, toggle, writes, locale, document, emit } = await open(lang);
    assert.equal(locale(), lang ?? 'en');
    assert.equal(toggle.textContent, messages.reminderPlan[i]);
    assert.equal(get('panel').hidden, false);
    assert.equal(document.activeElement, get('enabled'));
    assert.equal(get('enabled').checked, false);
    assert.equal(get('time').value, '09:00');
    assert.equal(get('from').value, '22:00');
    assert.equal(get('until').value, '07:00');
    assert.equal(matches(), 1);
    await edit('enabled', true);
    await edit('time', '06:00');
    assert.ok(get('check').textContent.includes('07:00'));
    assert.ok(get('check').textContent.includes(messages.reminderBelow[i]));
    await edit('threshold', '3');
    assert.equal(matches(), 2);
    assert.ok(get('check').textContent.includes(messages.reminderBelow[i]));
    await edit('threshold', '2');
    assert.deepEqual(writes, []);
    assert.ok(get('check').textContent.includes(messages.reminderReady[i]));
    assert.equal(get('status').textContent, messages.reminderDraft[i]);
    const checkMessage = goal => assert.equal(get('message').textContent, messages.reminderTitle[i] + '\n' +
      message('reminderBody', i, { due: 2, goal }));
    checkMessage(15);
    await get('save').click();
    assert.deepEqual(writes, [{ ...defaults, enabled: true, minute: 360, threshold: 2 }]);
    assert.equal(get('status').textContent, messages.reminderSaved[i]);
    await get('cancel').click();
    assert.equal(matches(), 0);
    await toggle.click();
    assert.equal(get('time').value, '06:00');
    assert.equal(get('threshold').value, '2');
    await id('planner-apply').click();
    await flush();
    checkMessage(29);
    await emit('review-reminder', { due: 2, goal: 29 });
    assert.equal(get('alert').hidden, false);
    assert.equal(get('body').textContent, message('reminderBody', i, { due: 2, goal: 29 }));
    await get('dismiss').click();
    assert.equal(get('alert').hidden, true);
    assert.equal(writes.length, 1);
  });
}

test('review reminders · native title and message agree with the preview in every locale', () => {
  const rust = fs.readFileSync(require.resolve('../src-tauri/src/ui_language.rs'), 'utf8');
  for (const key of ['reminderTitle', 'reminderBody']) {
    for (const text of messages[key]) assert.ok(rust.includes(JSON.stringify(text)), text);
  }
});

test('review reminders · invalid times, equal quiet boundaries and numeric limits block writes', async () => {
  const { get, edit, writes, matches } = await open();
  for (const value of ['0', '', '-1', '1.5', '2e1', '10000']) {
    await edit('threshold', value);
    assert.equal(get('status').textContent, messages.reminderInvalid[0]);
    assert.equal(get('save').disabled, true);
    assert.equal(get('preview').hidden, true);
    assert.equal(matches(), 0);
    await get('save').click();
  }
  await edit('threshold', '9999');
  await edit('time', '24:00');
  assert.equal(get('time').getAttribute('aria-invalid'), 'true');
  await edit('time', '00:00');
  await edit('from', '07:00');
  assert.equal(get('save').disabled, true);
  await edit('quiet', false);
  assert.equal(get('hours').hidden, true);
  assert.equal(get('save').disabled, false);
  assert.deepEqual(writes, []);
});

test('review reminders · an old preview cannot overwrite new input or reopen a cancelled panel', async () => {
  const pending = [];
  const { get, edit, matches, view } = await open(undefined, {
    review_reminder: ({ draft }) => draft ? new Promise(resolve => pending.push(() => resolve(view(draft))))
      : { plan: defaults, due: 2, goal: 15, local_date: '2024-02-28', effective_minute: 540, status: 'off' },
  });
  const older = edit('threshold', '9'), newer = edit('threshold', '2');
  pending[1]();
  await newer;
  pending[0]();
  await older;
  assert.equal(matches(), 2);
  const late = edit('time', '06:00');
  await get('cancel').click();
  pending[2]();
  await late;
  assert.equal(get('panel').hidden, true);
  assert.equal(matches(), 0);
});

test('review reminders · failed save keeps the draft and blocks duplicate writes until retry', async () => {
  let reject, calls = 0;
  const { get, edit, view, keydown, id } = await open(undefined, { save_review_reminder: ({ plan }) => {
    if (++calls === 1) return new Promise((_, fail) => { reject = fail; });
    return view(plan);
  } });
  await edit('enabled', true);
  const pending = get('save').click();
  await get('save').click();
  keydown('Escape');
  assert.equal(id('view-planner').hidden, false);
  assert.equal(calls, 1);
  reject('reminderSaveFailed');
  await pending;
  assert.equal(get('status').textContent, messages.reminderSaveFailed[0]);
  assert.equal(get('enabled').checked, true);
  await get('save').click();
  assert.equal(get('status').textContent, messages.reminderSaved[0]);
  assert.equal(calls, 2);
});

for (const outcome of ['success', 'failure']) {
  test('review reminders · applying a goal during a draft preview ignores late ' + outcome, async () => {
    let finish;
    const reads = [];
    const { id, get, edit, matches, writes, view } = await open(undefined, {
      review_reminder: ({ draft }) => {
        if (!draft) return { plan: defaults, due: 2, goal: 15, local_date: '2024-02-28',
          effective_minute: 540, status: 'off' };
        const snapshot = view(draft);
        reads.push([snapshot.goal, draft.threshold]);
        if (reads.length > 1) return snapshot;
        return new Promise((resolve, reject) => {
          finish = () => outcome === 'success' ? resolve(snapshot) : reject('reminderLoadFailed');
        });
      },
    });
    // The native read has already captured 15. Delay its reply until the goal
    // write and any follow-up read for the new goal have both completed.
    const old = edit('threshold', '2');
    assert.deepEqual(reads, [[15, 2]]);
    await id('planner-apply').click();
    await flush();
    assert.equal(id('planner-current').textContent, '29');
    finish();
    await old;
    assert.equal(get('status').textContent, messages.reminderDraft[0]);
    assert.equal(get('message').textContent, messages.reminderTitle[0] + '\n' +
      message('reminderBody', 0, { due: 2, goal: 29 }));
    assert.deepEqual(reads, [[15, 2], [29, 2]]);
    assert.equal(get('threshold').value, '2');
    assert.equal(matches(), 2);
    assert.equal(get('save').disabled, false);
    assert.deepEqual(writes, []);
  });
}

test('review reminders · a threshold edit supersedes the replacement preview for a new goal', async () => {
  const pending = [];
  const { id, get, edit, view, matches, writes } = await open(undefined, {
    review_reminder: ({ draft }) => {
      if (!draft) return { plan: defaults, due: 2, goal: 15, local_date: '2024-02-28',
        effective_minute: 540, status: 'off' };
      const snapshot = view(draft);
      if (draft.threshold === 9) return snapshot;
      return new Promise(resolve => pending.push(() => resolve(snapshot)));
    },
  });
  const old = edit('threshold', '2');
  await id('planner-apply').click();
  await flush();
  assert.equal(pending.length, 2);
  await edit('threshold', '9');
  pending[1]();
  pending[0]();
  await old;
  assert.equal(get('threshold').value, '9');
  assert.equal(matches(), 1);
  assert.equal(get('load').textContent, message('reminderLoad', 0, { days: 1, threshold: 9 }));
  assert.equal(get('save').disabled, false);
  assert.deepEqual(writes, []);
});
