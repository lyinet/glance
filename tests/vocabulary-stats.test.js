const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const sample = {
  total: 20, mastered: 9, learning: 6, due: 3, archived: 2,
  today: { added: 1, reviewed: 4 },
  last_7: { added: 5, reviewed: 18 },
  last_30: { added: 11, reviewed: 54 },
};
const empty = {
  total: 0, mastered: 0, learning: 0, due: 0, archived: 0,
  today: { added: 0, reviewed: 0 },
  last_7: { added: 0, reviewed: 0 },
  last_30: { added: 0, reviewed: 0 },
};
const app = (read, ui_lang) => start('index', { ui_lang }, {
  lexicon_list: () => [], vocabulary_stats: read,
});

for (const [column, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · vocabulary stats use a fresh full snapshot, with keyboard and button return', async () => {
    let reads = 0;
    const { id, document, keydown } = await app(() => { reads++; return sample; }, locale);
    await id('btn-book').click();
    assert.equal(reads, 0);
    id('lex-search').value = 'no matches';
    id('lex-search').oninput();
    assert.equal(id('lex-stats-open').textContent, messages.statsButton[column]);
    await id('lex-stats-open').click();
    assert.equal(id('view-lexicon').hidden, true);
    assert.equal(id('view-stats').hidden, false);
    assert.equal(document.activeElement, id('stats-back'));
    assert.equal(id('stats-title').textContent, messages.statsTitle[column]);
    assert.equal(id('view-stats').getAttribute('aria-label'), messages.statsTitle[column]);
    assert.equal(id('stats-content').hidden, false);
    assert.equal(id('stats-empty').hidden, true);
    assert.equal(id('stats-error').hidden, true);
    assert.equal(id('stats-loading').hidden, true);
    assert.equal(id('stats-total').textContent, '20');
    for (const name of ['mastered', 'learning', 'due', 'archived']) {
      assert.equal(id('stats-' + name).textContent, String(sample[name]));
      assert.equal(id('bar-' + name).style.flexGrow, String(sample[name]));
    }
    for (const period of ['today', 'last_7', 'last_30']) {
      for (const metric of ['added', 'reviewed']) {
        assert.equal(id('stats-' + period + '-' + metric).textContent, String(sample[period][metric]));
      }
    }
    keydown('Escape');
    await flush();
    assert.equal(id('view-stats').hidden, true);
    assert.equal(document.activeElement, id('lex-stats-open'));
    assert.equal(id('lex-search').value, 'no matches');
    await id('lex-stats-open').click();
    await id('stats-back').click();
    assert.equal(document.activeElement, id('lex-stats-open'));
    assert.equal(reads, 2);
  });

  test(locale + ' · distinguish load failure, empty book and retained review history', async () => {
    let reads = 0;
    const { id } = await app(() => {
      if (!reads++) throw new Error('private detail');
      return reads === 2 ? empty : { ...empty, last_30: { added: 0, reviewed: 8 } };
    }, locale);
    await id('lex-stats-open').click();
    assert.equal(id('stats-error').hidden, false);
    assert.equal(id('stats-error').textContent, messages.statsError[column]);
    assert.equal(id('stats-empty').hidden, true);
    await id('stats-refresh').click();
    assert.equal(id('stats-error').hidden, true);
    assert.equal(id('stats-empty').hidden, false);
    assert.equal(id('stats-empty').textContent, messages.statsEmpty[column]);
    assert.equal(id('stats-content').hidden, true);
    await id('stats-refresh').click();
    assert.equal(id('stats-empty').hidden, false);
    assert.equal(id('stats-content').hidden, false);
    assert.equal(id('stats-total').textContent, '0');
    assert.equal(id('stats-last_30-reviewed').textContent, '8');
  });
}

test('stale stats cannot replace a refresh or a reopened page', async () => {
  let resolve, reject;
  const results = [
    new Promise(done => { resolve = done; }),
    new Promise((_, fail) => { reject = fail; }),
    sample,
  ];
  const { id } = await app(() => results.shift(), 'en');
  const old = id('lex-stats-open').click();
  assert.equal(id('stats-loading').hidden, false);
  await id('stats-back').click();
  const slow = id('lex-stats-open').click();
  await id('stats-refresh').click();
  resolve(empty);
  await old;
  reject(new Error('late'));
  await slow;
  assert.equal(id('stats-error').hidden, true);
  assert.equal(id('stats-empty').hidden, true);
  assert.equal(id('stats-total').textContent, '20');
  assert.equal(id('stats-content').hidden, false);
});
