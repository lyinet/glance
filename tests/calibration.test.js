// Synthetic review history and a disposable native command double.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const epoch = Date.UTC(2026, 11, 31, 12);
const date = i => new Date(epoch + i * 86400000).toISOString().slice(0, 10);
const empty = () => ({ correct: 0, total: 0 });
function projection(current = 100, suggested = 120) {
  const load = (day, percent) => Number(day === 0 || day === (percent === 120 ? 4 : 3));
  return {
    current, suggested,
    bands: suggested === null ? Array.from({ length: 5 }, empty) :
      [{ correct: 10, total: 10 }, empty(), { correct: 10, total: 10 }, empty(), empty()],
    days: Array.from({ length: 7 }, (_, i) => ({
      date: date(i), current: load(i, current), suggested: load(i, suggested ?? current), reset: load(i, 100),
    })),
  };
}

async function open({ ui_lang, data = projection(), handlers = {} } = {}) {
  let stored = data;
  const writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    vocabulary_stats: () => ({ total: 0, archived: 0, mastered: 0, learning: 0, due: 0, tags: {} }),
    review_calibration: () => structuredClone(stored),
    set_review_calibration(args) {
      writes.push(structuredClone(args));
      assert.deepEqual(structuredClone(args.expected), stored);
      stored = projection(args.reset ? 100 : stored.suggested, stored.suggested);
      return structuredClone(stored);
    },
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return epoch; } } });
  const { id } = app, get = part => id('calibration-' + part);
  await id('btn-book').click();
  await id('lex-stats-open').click();
  assert.equal(id('view-stats').hidden, false);
  assert.equal(id('calibration').hidden, false);
  assert.equal(get('body').hidden, true);
  return { ...app, get, writes };
}

for (const [i, language] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('calibration · ' + (language || 'default English') + ' · inspect gaps, compare week, apply, reopen and reset', async () => {
    const { id, get, writes, locale } = await open({ ui_lang: language });
    assert.equal(locale(), language ?? 'en');
    assert.equal(get('title').textContent, messages.calibrationTitle[i]);
    assert.equal(get('open').textContent, messages.calibrationOpen[i]);
    await get('open').click();
    assert.equal(get('body').hidden, false);
    assert.equal(get('open')['aria-expanded'], 'true');
    assert.equal(get('bands').children.length, 5);
    assert.equal(get('bands').children[2].children[1].textContent, '10 / 10');
    assert.equal(get('bands').children[2].children[2].textContent, '100%');
    assert.equal(get('bands').children[3].children[2].textContent, '—');
    assert.equal(get('advice').textContent, messages.calibrationAdvice[i].replace('{factor}', '1.20'));
    assert.equal(get('days').children.length, 7);
    assert.deepEqual(get('days').children.map(row => row.firstElementChild.textContent), Array.from({ length: 7 }, (_, j) => date(j)));
    assert.equal(get('days').children[3].children[2].textContent, '0 (-1)');
    assert.equal(get('days').children[4].children[2].textContent, '1 (+1)');
    assert.equal(get('total').firstElementChild.children[1].textContent, '2');
    assert.equal(get('apply').textContent, messages.calibrationApply[i]);
    assert.equal(get('apply').disabled, false);
    assert.equal(get('reset').disabled, true);
    assert.deepEqual(writes, []);
    await get('apply').click();
    assert.deepEqual(writes, [{ expected: projection(), reset: false }]);
    assert.equal(get('status').textContent, messages.calibrationSaved[i].replace('{factor}', '1.20'));
    assert.equal(get('apply').disabled, true);
    assert.equal(get('reset').disabled, false);
    await get('apply').click();
    await id('stats-back').click();
    assert.equal(get('body').hidden, true);
    await id('lex-stats-open').click();
    await get('open').click();
    assert.match(get('summary').textContent, /1\.20/);
    assert.equal(get('advice').textContent, messages.calibrationMatched[i]);
    assert.equal(get('reset').textContent, messages.calibrationReset[i]);
    assert.equal(get('days').children[3].children[3].textContent, '1 (+1)');
    await get('reset').click();
    assert.equal(get('status').textContent, messages.calibrationSaved[i].replace('{factor}', '1.00'));
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], { expected: projection(120), reset: true });
  });
}

test('calibration · insufficient history suppresses advice and apply but still permits a reset', async () => {
  const data = projection(120, null);
  data.bands[1] = { total: 4, correct: 1 };
  const { get, writes } = await open({ data });
  await get('open').click();
  assert.equal(get('advice').textContent, messages.calibrationInsufficient[0]);
  assert.equal(get('bands').children[1].lastElementChild.textContent, '25%');
  assert.equal(get('days').children[2].children[2].textContent, '—');
  assert.equal(get('apply').disabled, true);
  await get('apply').click();
  assert.equal(writes.length, 0);
  assert.equal(get('reset').disabled, false);
  await get('reset').click();
  assert.equal(writes.length, 1);
  assert.match(get('summary').textContent, /1\.00/);
  assert.equal(get('apply').disabled, true);
});

test('calibration · reject implausible advice, overcounts, insufficient support and broken dates', async () => {
  let reply;
  const { get, writes } = await open({ handlers: { review_calibration: () => reply } });
  for (const corrupt of [
    data => { data.current = 79; }, data => { data.suggested = 121; },
    data => { data.bands[0].correct = 11; }, data => { data.bands[0] = empty(); },
    data => { data.days[4].date = date(5); }, data => { data.days.pop(); },
    data => { data.days[3].current = -1; }, data => { data.days.forEach((day, i) => { day.date = date(i - 1); }); },
  ]) {
    reply = projection();
    corrupt(reply);
    await get('open').click();
    assert.equal(get('body').hidden, true);
    assert.equal(get('status').textContent, messages.calibrationLoadFailed[0]);
    await get('apply').click();
  }
  assert.deepEqual(writes, []);
});

test('calibration · stale, failed or mismatched saves require refreshing the preview', async () => {
  let attempts = 0;
  const { get, id } = await open({ handlers: {
    set_review_calibration() {
      attempts++;
      if (attempts === 1) throw 'calibrationChanged';
      if (attempts === 2) throw Error('write');
      return projection();
    },
  } });
  await get('open').click();
  for (const [i, key] of ['calibrationChanged', 'calibrationSaveFailed', 'calibrationChanged'].entries()) {
    await get('apply').click();
    assert.equal(get('status').textContent, messages[key][0]);
    assert.match(get('summary').textContent, /1\.00/);
    assert.equal(get('apply').disabled, true);
    await get('apply').click();
    assert.equal(attempts, i + 1);
    await id('stats-refresh').click();
    assert.equal(get('apply').disabled, false);
  }
});

test('calibration · a detached read must not unlock a later pending write on another visit', async () => {
  const old = Promise.withResolvers(), saving = Promise.withResolvers();
  let reads = 0, writes = 0;
  const { id, get } = await open({ handlers: {
    review_calibration: () => (++reads === 1 ? old.promise : projection()),
    set_review_calibration: () => { writes++; return saving.promise; },
  } });
  const first = get('open').click();
  await id('stats-back').click();
  await id('lex-stats-open').click();
  await get('open').click();
  const write = get('apply').click();
  await get('apply').click();
  assert.equal(writes, 1);
  await id('stats-back').click();
  await id('lex-stats-open').click();
  old.resolve(projection(100, null));
  await first;
  assert.equal(get('open').disabled, true);
  assert.equal(get('body').hidden, true);
  saving.resolve(projection(120));
  await write;
  assert.equal(get('open').disabled, false);
  assert.equal(get('body').hidden, true);
  assert.equal(get('status').textContent, '');
});
