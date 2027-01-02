// Synthetic calendar and in-memory command receipts. No user wordbook or services.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const startMs = Date.UTC(2028, 1, 28, 12);
const day = i => new Date(startMs + 86400000 * i).toISOString().slice(0, 10);
const marker = { word: 'maple', added: 1, reviews: 0, due: 100 };
const card = { marker, meaning: 'a tree with lobed leaves' };
const quota = (i, new_words, review = 0, scheduled = review, repeats = 0) => ({
  date: day(i), new_words, review, scheduled, repeats,
});
function plan(fields = {}) {
  return {
    today: day(0), date: day(2), completed: 0, total: 6, adjustment: 0, shortfall: 0, card,
    days: [quota(0, 1, 1), quota(1, 0, 2), quota(2, 2)], ...fields,
  };
}
const after = () => plan({
  completed: 1, card: null, days: [quota(0, 0, 1), quota(1, 0, 2), quota(2, 2)],
});
const ahead = () => plan({
  completed: 3, adjustment: 1, card: null, days: [quota(0, 0), quota(1, 0, 2), quota(2, 1)],
});
async function open({ lang, saved = null, handlers = {}, clock = () => startMs, browser = {} } = {}) {
  const writes = [], rates = [], undos = [];
  const page = await start('index', { ui_lang: lang }, {
    lexicon_list: () => [],
    exam_plan: () => structuredClone(saved),
    set_exam_date: args => {
      writes.push(structuredClone(args));
      return saved = args.date === null ? null : plan();
    },
    grade_exam: args => {
      rates.push(structuredClone(args));
      saved = after();
      return { today_reviewed: 1, undo_id: '1' };
    },
    echo_undo_grade: args => {
      undos.push(structuredClone(args));
      saved = plan();
      return { today_reviewed: 0 };
    },
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return clock(); } }, ...browser });
  const { id } = page;
  await id('btn-book').click();
  await id('lex-exam').click();
  const date = id('exam-date'), target = id('exam-target');
  function edit(d, n) {
    date.value = d;
    target.value = String(n);
    target.oninput();
  }
  return { ...page, date, target, writes, rates, undos, edit, replace: data => { saved = data; } };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('exam plan · ' + (lang || 'default English') + ' · target, SRS load, rating, undo and reflow', async () => {
    const { id, locale, date, target, writes, rates, undos, edit, replace, keydown, document } = await open({ lang });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-exam').textContent, messages.examTitle[i]);
    assert.equal(id('view-exam').hidden, false);
    assert.equal(document.activeElement, date);
    assert.equal(id('exam-data').hidden, true);
    assert.equal(date.min, day(0));
    assert.equal(date.max, day(365));
    edit(day(2), 6);
    await id('exam-save').click();
    assert.deepEqual(writes, [{ date: day(2), target: 6 }]);
    assert.equal(target.value, '6');
    assert.equal(id('exam-countdown').textContent, messages.examDays[i].replace('{date}', day(2)).replace('{days}', '2'));
    assert.equal(id('exam-meter').max, 6);
    assert.equal(id('exam-meter').value, 0);
    assert.equal(id('exam-adjustment').textContent, messages.examOnTrack[i]);
    const rows = id('exam-days');
    assert.equal(rows.children.length, 3);
    assert.deepEqual(rows.children[1].children.map(c => c.textContent), ['2028-02-29', '0', '2', '2', '2']);
    assert.equal(id('exam-word').textContent, 'maple');
    assert.equal(id('exam-meaning').hidden, true);
    await id('exam-show').click();
    assert.equal(id('exam-meaning').textContent, card.meaning);
    await id('exam-good').click();
    assert.deepEqual(rates, [{ date: day(2), today: day(0), target: 6, marker, remembered: true }]);
    assert.equal(id('exam-meter').value, 1);
    assert.equal(rows.children[0].children[1].textContent, '0');
    assert.equal(id('exam-undo').hidden, false);
    await id('exam-undo').click();
    assert.deepEqual(undos, [{ word: 'maple', undoId: '1' }]);
    assert.equal(id('exam-meter').value, 0);
    replace(ahead());
    await id('exam-refresh').click();
    assert.equal(id('exam-adjustment').textContent, messages.examAhead[i].replace('{count}', '1'));
    assert.equal(id('exam-quota').textContent, messages.examCaughtUp[i]);
    assert.equal(id('exam-meter').value, 3);
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-exam'));
    await id('lex-exam').click();
    assert.equal(id('exam-meter').value, 3);
    await id('exam-clear').click();
    assert.equal(writes.length, 1);
    await id('exam-clear').click();
    assert.deepEqual(writes[1], { date: null, target: 0 });
    assert.equal(id('exam-data').hidden, true);
  });
}

test('exam plan · invalid dates and zero, missing, fractional or excessive targets never replace saved work', async () => {
  const { id, edit, writes, target, document } = await open({ saved: plan() });
  for (const bad of ['', '2028-02-30', day(-1), day(366)]) {
    edit(bad, 6);
    await id('exam-save').click();
    assert.equal(id('exam-status').textContent, messages.examInvalid[0]);
  }
  for (const bad of ['', '0', '1.5', '-2', '1e2', '1000001']) {
    edit(day(2), bad);
    await id('exam-save').click();
    assert.equal(id('exam-status').textContent, messages.examTargetInvalid[0]);
    assert.equal(document.activeElement, target);
  }
  assert.deepEqual(writes, []);
  assert.equal(id('exam-meter').max, 6);
});

test('exam plan · UTC rollover shows backlog, exam day and expiry without losing a date or target draft', async () => {
  let ms = startMs;
  const { id, edit, date, target, replace, window } = await open({ saved: plan(), clock: () => ms });
  edit(day(8), 37);
  ms += 86400000;
  replace(plan({ today: day(1), adjustment: -2, days: [quota(1, 1, 2), quota(2, 3)] }));
  window.dispatchEvent({ type: 'focus' });
  await flush();
  assert.equal(id('exam-adjustment').textContent, messages.examBehind[0].replace('{count}', '2'));
  assert.equal(id('exam-days').children.length, 2);
  assert.equal(date.value, day(8));
  assert.equal(target.value, '37');
  ms += 86400000;
  replace(plan({ today: day(2), days: [quota(2, 4, 2)] }));
  await id('exam-refresh').click();
  assert.equal(id('exam-countdown').textContent, messages.examToday[0].replace('{date}', day(2)));
  ms += 86400000;
  replace(plan({ today: day(3), card: null, days: [] }));
  await id('exam-refresh').click();
  assert.equal(id('exam-countdown').textContent, messages.examExpired[0].replace('{date}', day(2)));
  assert.equal(id('exam-card').hidden, true);
  assert.equal(id('exam-calendar').hidden, true);
  assert.equal(id('exam-meter').hidden, true);
  assert.equal(id('exam-quota').textContent, '');
});

test('exam plan · repeats outlive coverage, shortage shows reserved slots and malformed loads fail closed', async () => {
  const { id, replace } = await open({ saved: plan({ completed: 6, card: null,
    days: [quota(0, 0, 2, 2, 2), quota(1, 0), quota(2, 0)] }) });
  assert.ok(id('exam-quota').textContent.includes(messages.examRepeat[0]));
  assert.equal(id('exam-days').children[0].children[3].textContent, '2');
  replace(plan({ shortfall: 3, card: null }));
  await id('exam-refresh').click();
  assert.equal(id('exam-shortfall').textContent, messages.examShortfall[0].replace('{count}', '3'));
  for (const invalid of [plan({ total: 0 }), plan({ total: 9 }), plan({ today: day(-1) }),
    plan({ completed: 6 }), plan({ shortfall: 9 }), plan({ days: [quota(0, 6)] })]) {
    replace(invalid);
    await id('exam-refresh').click();
    assert.equal(id('exam-data').hidden, true);
    assert.equal(id('exam-status').textContent, messages.examLoadFailed[0]);
  }
});

test('exam plan · stale or pending rating cannot advance progress or submit twice', async () => {
  let fail, calls = 0;
  const { id } = await open({ saved: plan(), handlers: {
    grade_exam: () => { calls++; return new Promise((_, reject) => { fail = reject; }); },
  } });
  id('exam-show').click();
  const pending = id('exam-again').click();
  assert.equal(id('exam-back').disabled, true);
  id('exam-good').click();
  assert.equal(calls, 1);
  fail('examChanged');
  await pending;
  assert.equal(id('exam-data').hidden, true);
  assert.equal(id('exam-status').textContent, messages.examChanged[0]);
  await id('exam-refresh').click();
  assert.equal(id('exam-meter').value, 0);
  assert.equal(id('exam-meaning').hidden, true);
});
