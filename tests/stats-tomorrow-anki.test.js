const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

process.env.TZ = 'America/Denver';
const localToday = Date.UTC(2026, 2, 8, 7) / 1000;
const localTomorrow = Date.UTC(2026, 2, 9, 6) / 1000;
const now = localToday - 60;
const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';
const entry = (word, due, extra = {}) => ({
  word, due, stage: 0, archived: false, gloss: '', definition: '', tags: [], sightings: [], ...extra,
});
const stats = total => ({ total, due: 0, mastered: 0, learning: total, archived: 0, tags: {},
  forecast: Array.from({ length: 7 }, (_, i) => ({ date: '2026-03-' + String(8 + i).padStart(2, '0'), due: 0 })) });

async function open({ ui_lang, clock = { now }, total = 2, list = () => [], tsv = header + 'sample\tmeaning\ttag\n', copy, ...handlers } = {}) {
  const reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    vocabulary_stats: () => stats(total),
    lexicon_list: () => list(),
    review_tomorrow_anki_tsv(args) { reads.push(structuredClone(args)); return tsv; },
    copy(args) { writes.push(structuredClone(args)); return copy?.(); },
    ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return {
    ...app,
    button: app.id('stats-tomorrow-anki-copy'),
    status: app.id('stats-tomorrow-anki-copy-status'),
    reads, writes,
  };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((ui_lang || 'default English') + ' · copies the exact local tomorrow queue as three-column Anki TSV', async () => {
    const entries = [
      entry('late', localToday + 3600, { gloss: 'short', tags: ['later'], sightings: [{ sentence: 'Example.' }] }),
      entry('early', localToday, { definition: 'fallback', tags: ['first'] }),
      entry('today', localToday - 1), entry('next-day', localTomorrow),
      entry('mastered', localToday, { stage: 8 }), entry('archived', localToday, { archived: true }),
    ];
    const tsv = header + 'early\tfallback\tfirst\nlate\tshort<br>Example.\tlater\n';
    const { id, button, status, reads, writes } = await open({ ui_lang, list: () => entries, tsv });
    assert.equal(id('stats-tomorrow-title').textContent, messages.statsTomorrow[i]);
    assert.equal(button.textContent, messages.statsCopyAnki[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-tomorrow-anki-copy stats-tomorrow-title');
    assert.equal(status.textContent, messages.statsTomorrowAnkiHint[i]);
    await button.click();
    assert.deepEqual(reads, [{ words: ['early', 'late'], due: [localToday, localToday + 3600] }]);
    assert.deepEqual(writes, [{ text: tsv }]);
    assert.equal(status.textContent, messages.statsTomorrowAnkiCopied[i]);
    const rows = writes[0].text.slice(header.length).trimEnd().split('\n');
    assert.ok(rows.every(row => row.split('\t').length === 3));
  });
}

test('an empty local tomorrow queue never calls the TSV command or changes the clipboard', async () => {
  const { button, status, reads, writes } = await open({
    list: () => [entry('today', localToday - 1), entry('later', localTomorrow)],
  });
  await button.click();
  assert.equal(status.textContent, messages.tomorrowEmpty[0]);
  assert.equal(reads.length, 0);
  assert.equal(writes.length, 0);
  assert.equal(button.disabled, true);
});

test('malformed or rejected TSV snapshots remain stale and never reach the clipboard', async () => {
  let reply = header;
  const { id, button, status, writes } = await open({
    list: () => [entry('tomorrow', localToday)],
    review_tomorrow_anki_tsv() { if (reply === null) throw Error('synthetic stale snapshot'); return reply; },
  });
  for (reply of [header, header + 'word\tmeaning\n', header + '\tmeaning\ttag\n',
    header + 'word\tmeaning\ttag\n#deck:unexpected\n', null]) {
    await id('stats-refresh').click();
    await button.click();
    assert.equal(status.textContent, messages.queueCopyStale[0]);
    assert.ok(status.classList.contains('error'));
    assert.equal(writes.length, 0);
  }
});

test('the Anki export lock spans the TSV read and clipboard and follows a language change', async () => {
  const config = Promise.withResolvers(), lookup = Promise.withResolvers(), clipboard = Promise.withResolvers();
  const { id, button, status, writes } = await open({
    list: () => [entry('tomorrow', localToday)],
    review_tomorrow_anki_tsv: () => lookup.promise,
    copy: () => clipboard.promise,
    get_config: () => config.promise,
  });
  const pending = button.click();
  await flush();
  assert.equal(status.textContent, messages.statsTomorrowAnkiCopying[0]);
  assert.ok(button.disabled && id('stats-tomorrow-copy').disabled && id('stats-forecast-copy').disabled);
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  lookup.resolve(header + 'tomorrow\t\t\n');
  await flush();
  assert.equal(status.textContent, messages.statsTomorrowAnkiCopying[2]);
  clipboard.resolve();
  await pending;
  assert.equal(status.textContent, messages.statsTomorrowAnkiCopied[2]);
  assert.equal(writes.length, 1);
  assert.match(writes[0].text, /tomorrow\t\t/);
});

test('a late clipboard reply cannot replace a newer tomorrow Anki receipt or unlock it early', async () => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  let copies = 0;
  const { id, button, status } = await open({
    list: () => [entry('tomorrow', localToday)],
    tsv: header + 'tomorrow\t\t\n',
    copy: () => ++copies === 1 ? first.promise : second.promise,
  });
  const old = button.click();
  await flush();
  await id('stats-refresh').click();
  const fresh = button.click();
  await flush();
  first.reject(Error('synthetic old clipboard failure'));
  await old;
  assert.equal(status.textContent, messages.statsTomorrowAnkiCopying[0]);
  assert.equal(button.disabled, true);
  second.resolve();
  await fresh;
  assert.equal(copies, 2);
  assert.equal(status.textContent, messages.statsTomorrowAnkiCopied[0]);
});

test('a local-midnight change during list or TSV lookup aborts without a clipboard write', async () => {
  for (const stage of ['lexicon_list', 'review_tomorrow_anki_tsv']) {
    const wait = Promise.withResolvers(), clock = { now };
    const { button, status, writes } = await open({
      clock, list: () => stage === 'lexicon_list' ? wait.promise : [entry('tomorrow', localToday)],
      review_tomorrow_anki_tsv: () => stage === 'review_tomorrow_anki_tsv' ? wait.promise : header + 'tomorrow\t\t\n',
    });
    const pending = button.click();
    await flush();
    clock.now = localToday;
    wait.resolve(stage === 'lexicon_list' ? [entry('tomorrow', localToday)] : header + 'tomorrow\t\t\n');
    await pending;
    assert.equal(writes.length, 0);
    assert.equal(status.textContent, messages.statsTomorrowAnkiHint[0]);
  }
});
