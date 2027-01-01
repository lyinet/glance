const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cloze, wordRangeIn } = require('../ui/lib/helpers.js');
const { start } = require('./ui-harness.js');

test('Echo chooses an exact whole word before inflections and preserves source offsets', () => {
  assert.deepEqual(cloze('A caterpillar met a CAT.', 'cat'), ['A caterpillar met a ', 'CAT', '.']);
  assert.equal(cloze('The theater is here.', 'he'), null);
  assert.equal(cloze('Theater, she, he-man, he2, _he.', 'HE'), null);
  const prefix = 'İ 🐾 Cat’s cats met a ‘';
  const sentence = prefix + 'CaT’.';
  assert.deepEqual(wordRangeIn(sentence, ' CAT '), [prefix.length, prefix.length + 3]);
  assert.deepEqual(cloze(sentence, 'cat'), [prefix, 'CaT', '’.']);
});

test('Echo hides the whole possessive or inflection when no exact word occurs', () => {
  for (const [word, form] of [['cat', "CAT's"], ['dog', 'Dog’s'], ['study', 'studies'],
    ['running', 'runs'], ['hope', 'hoped'], ['try', 'tried'], ['flies', 'fly'], ['big', 'biggest']]) {
    assert.deepEqual(cloze('Look at ' + form + '!', word), ['Look at ', form, '!'], form);
  }
});

test('Echo rejects misleading suffixes on either side of the match', () => {
  assert.equal(cloze('The wind is here.', 'win'), null);
  assert.equal(cloze('A win!', 'wind'), null);
  assert.equal(cloze('The forest.', 'for'), null);
  assert.deepEqual(cloze('The wind kept winning.', 'win'), ['The wind kept ', 'winning', '.']);
});

test('Echo skips an unusable sighting and reveals only the original inflected answer', async () => {
  const card = {
    word: 'win', gloss: 'succeed', definition: '', encounters: 2, added: 1,
    sightings: ['The wind kept WINNING.', 'Cold wind.'].map(sentence => ({ sentence, app: 'Reader', ts: 1 })),
    preview: { again: 1, hard: 2, good: 3, easy: 4 },
  };
  const { id } = await start('index', {}, {
    echo_round: () => ({ cards: [card], progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 } }),
  });
  await id('lex-review').click();
  const prompt = id('rv-prompt');
  assert.match(prompt.textContent, /^The wind kept …\./);
  assert.equal(id('rv-nav').hidden, true);
  id('rv-show').click();
  assert.equal(prompt.querySelector('.blank').textContent, 'WINNING');
});
