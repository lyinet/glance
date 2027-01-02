// Synthetic native snapshots, in-memory browser storage and the real view scripts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto, createHash } = require('node:crypto');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const pending = 'glance.achievements.pending.v1';
const text = 'Two lanterns lit the path.';
const fingerprint = createHash('sha256').update(text).digest('hex');
const day = Date.UTC(2024, 1, 29) / 1000;
function memory() {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
}
const targets = { streak: [1, 3, 7, 30], mastery: [1, 10, 50, 100], dictation: [1, 5, 10, 20], reading: [1, 5, 10, 25] };
function ledger(values = {}) {
  const earned = new Set(), ids = new Set(), calls = [];
  function snapshot({ articles }) {
    calls.push([...articles]);
    for (const id of articles) ids.add(id);
    const groups = Object.entries(targets).map(([kind, goals]) => {
      const value = kind === 'reading' ? ids.size : values[kind] ?? 0;
      const badges = goals.map(target => {
        const key = kind + target, fresh = value >= target && !earned.has(key);
        if (fresh) earned.add(key);
        return { target, fresh, unlocked_at: earned.has(key) ? day : null, progress: earned.has(key) ? target : value };
      });
      return { kind, value, badges };
    });
    return { current_streak: 0, groups };
  }
  return { values, ids, calls, snapshot };
}
async function app(book, { lang, store = memory(), handlers = {} } = {}) {
  const page = await start('index', { ui_lang: lang }, {
    lexicon_list: () => [], achievement_wall: book.snapshot, ...handlers,
  }, undefined, undefined, { crypto: webcrypto, localStorage: store });
  const { id } = page;
  const get = part => id('achievement-' + part);
  async function open() {
    await id('btn-book').click();
    await id('lex-achievements').click();
    assert.equal(id('view-achievements').hidden, false);
    assert.equal(id('view-lexicon').hidden, true);
  }
  const tiles = () => get('groups').querySelectorAll('.achievement-tile');
  return { ...page, get, open, tiles };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('badge wall · ' + (lang || 'default English') + ' · real entry, earned dates, progress, filters and return focus', async () => {
    const book = ledger({ streak: 3, mastery: 10, dictation: 4 });
    const { get, id, locale, open, tiles, document, keydown } = await app(book, { lang });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-achievements').textContent, messages.achievementTitle[i]);
    assert.equal(get('alert').hidden, false);
    assert.ok(get('news').textContent.includes(messages.achievementDictation[i]));
    await get('dismiss').click();
    await open();
    assert.equal(get('alert').hidden, true);
    assert.equal(get('count').textContent, messages.achievementCount[i].replace('{earned}', 5).replace('{total}', 16));
    assert.equal(tiles().length, 16);
    assert.equal(tiles()[1].querySelector('time').textContent, '2024-02-29');
    assert.equal(tiles()[1].querySelector('small').textContent, messages.achievementEarned[i]);
    assert.equal(tiles()[2].querySelector('small').textContent, messages.achievementLocked[i]);
    const progress = tiles()[2].querySelector('progress');
    assert.deepEqual([progress.value, progress.max], [3, 7]);
    assert.ok(progress.getAttribute('aria-label').includes(messages.achievementStreak[i]));
    assert.equal(tiles()[9].querySelector('.achievement-progress').textContent, '4 / 5');
    await get('earned').click();
    assert.equal(tiles().length, 5);
    await get('locked').click();
    assert.equal(tiles().length, 11);
    assert.equal(get('locked').getAttribute('aria-pressed'), 'true');
    book.values.mastery = 9;
    await get('refresh').click();
    await get('all').click();
    assert.equal(tiles()[5].querySelector('.achievement-progress').textContent, '10 / 10');
    assert.equal(tiles()[6].querySelector('.achievement-progress').textContent, '9 / 50');
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-achievements'));
  });
}

test('badge wall · last page, whitespace deduplication, an actual new article and a restart', async () => {
  const book = ledger(), store = memory();
  const { id, get } = await app(book, { store });
  await id('btn-book').click();
  await id('lex-reader').click();
  async function finish(source) {
    id('reader-input').value = source;
    await id('reader-start').click();
    await id('reader-finish').click();
  }
  await finish('  Two  lanterns\nlit the path. ');
  assert.deepEqual([...book.ids], [fingerprint]);
  assert.equal(get('alert').hidden, false);
  assert.ok(get('news').textContent.includes(messages.achievementReading[0]));
  await get('dismiss').click();
  await id('reader-finish').click(); // Read again
  await id('reader-finish').click();
  await id('reader-new').click();
  await finish(text);
  assert.equal(book.ids.size, 1);
  assert.equal(get('alert').hidden, true);
  await id('reader-new').click();
  await finish('Fresh '.repeat(101));
  assert.equal(id('reader-finish').hidden, true);
  assert.equal(book.ids.size, 1);
  await id('reader-next').click();
  await id('reader-finish').click();
  assert.equal(book.ids.size, 2);
  assert.ok(book.calls.flat().every(id => /^[0-9a-f]{64}$/.test(id)));
  assert.equal(store.getItem(pending), null);
  const next = await app(book, { store });
  await next.open();
  assert.equal(next.tiles()[13].querySelector('.achievement-progress').textContent, '2 / 5');
  assert.equal(next.get('alert').hidden, true);
});

test('badge wall · failed save keeps only a pending ID and restores it after clearing and restarting', async () => {
  const book = ledger(), store = memory();
  const { id, get } = await app(book, { store, handlers: {
    achievement_wall(args) {
      if (args.articles.length) throw 'achievementSaveFailed';
      return book.snapshot(args);
    },
  } });
  await id('btn-book').click();
  await id('lex-reader').click();
  id('reader-input').value = text;
  await id('reader-start').click();
  await id('reader-finish').click();
  assert.equal(get('news').textContent, messages.achievementSaveFailed[0]);
  assert.equal(book.ids.size, 0);
  assert.deepEqual(JSON.parse(store.getItem(pending)), [fingerprint]);
  await id('reader-clear').click();
  await id('reader-clear').click();
  const next = await app(book, { store });
  await next.open();
  assert.equal(book.ids.size, 1);
  assert.equal(store.getItem(pending), null);
  assert.equal(next.get('alert').hidden, false);
  assert.equal(next.tiles()[12].querySelector('time').textContent, '2024-02-29');
});

test('badge wall · an in-flight refresh preserves a one-time unlock and the later current value', async () => {
  const book = ledger();
  let resolve, delay = false;
  const { get, open, tiles, window } = await app(book, { handlers: {
    achievement_wall(args) {
      const result = book.snapshot(args);
      return delay ? new Promise(done => { resolve = () => done(result); }) : result;
    },
  } });
  await open();
  await get('earned').click();
  assert.equal(get('empty').textContent, messages.achievementNone[0]);
  await get('all').click();
  delay = true;
  book.values.mastery = 10;
  const first = get('refresh').click();
  await flush();
  book.values.mastery = 9;
  window.dispatchEvent({ type: 'focus' });
  delay = false;
  resolve();
  await first;
  assert.ok(get('news').textContent.includes(messages.achievementSilver[0]));
  assert.equal(tiles()[6].querySelector('.achievement-progress').textContent, '9 / 50');
  await get('dismiss').click();
  await get('refresh').click();
  assert.equal(get('alert').hidden, true);
});
