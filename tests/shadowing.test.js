const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { segments } = require('../ui/lib/shadowing.js');

const marker = { word: 'harbor', added: 3, reviews: 2, due: 2000000000 };
const entry = { ...marker, definition: 'n. sheltered port', gloss: 'port', encounters: 1, stage: 1,
  sightings: [{ sentence: 'At dawn, we reached the harbor. All aboard!', ts: 7, app: '' }] };
const saved = { ...marker, due: 50 };
function storage() {
  const data = new Map();
  return { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) };
}

async function open({ lang, localStorage = storage(), device = true, book = [entry], override = {} } = {}) {
  const sent = [], writes = [], timers = new Map();
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(book),
    queue_writing_miss: data => { writes.push(structuredClone(data)); return saved; },
    echo_today: () => ({
      as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: 1,
      items: [{ word: 'harbor', interval_days: 1, due: 50 }],
      round: { progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
        cards: [{ ...entry, preview: { again: 1, hard: 2, good: 3, easy: 4 } }] },
    }),
    ...override,
  }, undefined, undefined, {
    localStorage,
    ...device && { SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      speechSynthesis: { speak: u => sent.push(u), cancel() {} } },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const get = id => app.id('shadow-' + id);
  await app.id('btn-book').click();
  await app.id('lex-shadow').click();
  assert.equal(app.id('view-shadow').hidden, false);
  assert.equal(app.id('view-lexicon').hidden, true);
  const finish = async () => {
    await get('play').click();
    sent.at(-1).onend();
    await flush();
    assert.equal(get('smooth').disabled, false);
  };
  const tick = ms => {
    const timer = [...timers].find(([, delay]) => delay === ms);
    assert.ok(timer, 'pending timer ' + ms);
    timers.delete(timer[0]);
    timer[0]();
  };
  return { ...app, get, sent, writes, finish, tick, timers };
}

test('shadow · punctuation, decimal points, line separators, short clauses and long phrases', () => {
  assert.deepEqual(segments(' We paid 3.50. “Ready?”\u2028走吧，快走！\u2029🛶\n One; two.'),
    ['We paid 3.50.', '“Ready?”', '走吧，', '快走！', 'One;', 'two.']);
  assert.deepEqual(segments('one two three four five six seven eight nine ten eleven twelve thirteen.'),
    ['one two three four five six seven eight nine ten eleven twelve', 'thirteen.']);
  assert.deepEqual(segments(null), []);
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('shadow · ' + (lang || 'default English') + ' · play, resume, rate, repeat difficult segments and review', async () => {
    const localStorage = storage();
    const a = await open({ lang, localStorage });
    assert.equal(a.locale(), lang ?? 'en');
    assert.equal(a.id('lex-shadow').textContent, messages.shadowTitle[i]);
    assert.equal(a.get('line').textContent, 'At dawn,');
    a.get('stumble').click();
    assert.deepEqual(a.writes, []);
    a.get('slow').click();
    await a.finish();
    assert.equal(a.sent[0].rate, 0.75);
    assert.equal(a.sent[0].text, 'At dawn,');
    await a.get('smooth').click();
    assert.equal(a.get('meter').value, 1);
    assert.deepEqual(a.writes, []);
    assert.ok(!localStorage.getItem('glance.shadowing.v1').includes('At dawn'));
    a.keydown('Escape');
    await flush();
    assert.equal(a.document.activeElement, a.id('lex-shadow'));
    const b = await open({ lang, localStorage });
    const { get, id, sent, finish } = b;
    assert.equal(get('line').textContent, 'we reached the harbor.');
    assert.equal(get('slow').getAttribute('aria-pressed'), 'true');
    assert.match(get('history').textContent, new RegExp(messages.shadowSmooth[i]));
    get('fast').click();
    await finish();
    assert.equal(sent[0].rate, 1.25);
    await get('stumble').click();
    assert.deepEqual(b.writes, [{ marker }]);
    assert.equal(get('status').textContent, messages.quizQueued[i].replace('{words}', 'harbor'));
    assert.equal(get('behind').disabled, true);
    get('normal').click();
    await finish();
    assert.equal(sent[1].rate, 1);
    await get('behind').click();
    assert.equal(get('meter').value, 3);
    assert.equal(get('history').children.length, 3);
    assert.equal(get('progress').textContent, messages.shadowDone[i].replace('{smooth}', 1).replace('{total}', 3).replace('{hard}', 2));
    assert.equal(get('difficult').hidden, false);
    assert.equal(get('queue').hidden, false);
    await get('queue').click();
    assert.equal(id('view-shadow').hidden, true);
    assert.equal(id('rv-title').textContent, messages.queueTitle[i]);
    await id('queue-start').click();
    await id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'harbor');
    const c = await open({ lang, localStorage });
    assert.equal(c.get('history').children.length, 3);
    c.get('difficult').click();
    assert.equal(c.get('line').textContent, 'we reached the harbor.');
    assert.equal(c.get('meter').max, 2);
    assert.equal(c.get('meter').value, 0);
  });
}

test('shadow · mixed scripts respect the twelve-beat limit after a platform code', () => {
  assert.deepEqual(segments('请从B2出口步行到十字路口再左转。'), ['请从B2出口步行到十字路口', '再左转。']);
});

test('shadow · mixed scripts highlight the code and following characters on separate beats', async () => {
  const book = [{ ...entry, sightings: [{ sentence: 'B2出口。', ts: 8 }] }];
  const { get, tick } = await open({ device: false, book });
  get('play').click();
  const line = get('line');
  assert.equal(line.textContent, 'B2出口。');
  assert.equal(line.firstElementChild.textContent, 'B2');
  for (const [i, text] of ['出', '口'].entries()) {
    assert.equal(line.children[i + 1].className, '');
    tick(400);
    assert.equal(line.children[i + 1].textContent, text);
    assert.equal(line.children[i + 1].className, 'read');
    assert.equal(get('smooth').disabled, true);
  }
  tick(400);
  assert.equal(get('smooth').disabled, false);
});

test('shadow · timed text at the selected speed, stopped playback and native fallback', async () => {
  for (const mode of ['absent', 'error', 'stall', 'manual']) {
    const { get, tick, sent, timers, document } = await open({ device: mode !== 'absent' });
    get('fast').click();
    get('play').click();
    if (mode === 'error') sent[0].onerror();
    if (mode === 'stall') tick(10000 + 'At dawn,'.length * 200 / 1.25);
    if (mode === 'manual') get('text').click();
    assert.equal(get('mode').textContent, messages.shadowPace[0]);
    assert.equal(get('line').firstElementChild.className, 'read');
    tick(320);
    assert.equal(get('line').children[2].className, 'read');
    assert.equal(get('smooth').disabled, true);
    tick(320);
    assert.equal(get('smooth').disabled, false);
    get('play').click();
    document.hidden = true;
    document.dispatchEvent({ type: 'visibilitychange' });
    assert.ok(![...timers.values()].includes(320));
    assert.equal(get('smooth').disabled, true);
  }
});

test('shadow · keep a failed rating pending, guard duplicate requests and retry after a failed return', async () => {
  let release, tries = 0, reads = 0;
  const { get, finish } = await open({ override: {
    lexicon_list: () => { if (reads++) throw new Error(); return [entry]; },
    queue_writing_miss: () => ++tries === 1 ? new Promise(resolve => { release = resolve; }) : saved,
  } });
  await finish();
  const pending = get('behind').click();
  get('stumble').click();
  assert.equal(tries, 1);
  assert.equal(get('back').disabled, true);
  release({ ...saved, added: 4 });
  await pending;
  assert.equal(get('meter').value, 0);
  assert.equal(get('retry').hidden, false);
  await get('back').click();
  assert.equal(get('status').textContent, messages.sentenceReturnFailed[0]);
  await get('retry').click();
  assert.equal(get('history').children.length, 1);
  assert.match(get('history').textContent, /Couldn’t keep up/);
  assert.equal(tries, 2);
});

test('shadow · invalid storage, unavailable writes, stale cards and no eligible examples', async () => {
  const a = await open({ localStorage: { getItem: () => '{', setItem: () => assert.fail() },
    override: { queue_writing_miss: () => { throw 'writingChanged'; } } });
  await a.finish();
  await a.get('stumble').click();
  assert.equal(a.get('status').textContent, messages.guessChanged[0]);
  assert.equal(a.get('storage').textContent, messages.guessReadFailed[0]);
  assert.equal(a.get('history').children.length, 0);
  const b = await open({ localStorage: { getItem() {}, setItem() { throw new Error(); } } });
  await b.finish();
  await b.get('smooth').click();
  assert.equal(b.get('storage').textContent, messages.shadowUnsaved[0]);
  assert.equal(b.get('meter').value, 1);
  const c = await open({ book: [{ ...entry, archived: true }, { ...entry, stage: 8 }, { ...entry, sightings: [] }] });
  assert.equal(c.get('progress').textContent, messages.shadowEmpty[0]);
  assert.equal(c.get('card').hidden, true);
});
