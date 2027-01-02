const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { types, diagnose, correct } = require('../ui/lib/grammar-diagnosis.js');
const { deal, pools, answer } = require('../ui/lib/clinic-practice.js');
const messages = require('../ui/lib/messages.js');
const sample = 'She go to school in Monday. I ate a apple.';
const fixed = 'She goes to school on Monday. I ate an apple.';

test('clinic · nine rule types, ordered spans and targeted questions', () => {
  const cases = [
    ['agreement', 'She go home.', 'She goes home.'],
    ['past', 'Yesterday, I see a bird.', 'Yesterday, I saw a bird.'],
    ['bare', 'He can plays chess.', 'He can play chess.'],
    ['perfect', 'They have went home.', 'They have gone home.'],
    ['article', 'An university opened.', 'A university opened.'],
    ['time', 'We meet in Monday.', 'We meet on Monday.'],
    ['phrase', 'I am interested on art.', 'I am interested in art.'],
    ['plural', 'Two child play.', 'Two children play.'],
    ['comparison', 'It is more better.', 'It is better.'],
  ];
  assert.deepEqual(Object.keys(types), cases.map(row => row[0]));
  for (const [type, text, expected] of cases) {
    const findings = diagnose(text);
    assert.deepEqual(findings.map(f => f.type), [type]);
    assert.equal(correct(text, findings), expected);
    assert.deepEqual(diagnose(expected), []);
    const [item] = findings;
    for (const key of types[type]) assert.equal(messages[key].length, 3);
    for (const q of pools[type]) {
      assert.equal(messages[q.line].length, 3);
      assert.equal(messages[q.line][0].split('___').length, 2);
    }
    const round = deal(text, findings, item, () => 0.3);
    assert.equal(round.cards.length, 3);
    assert.equal(round.cards[0].filled, expected);
    assert.equal(new Set(round.cards.map(q => q.prompt)).size, 3);
    for (const q of round.cards) {
      assert.equal(q.type, type);
      assert.ok(q.prompt.includes('___'));
      assert.equal(q.filled, q.prompt.replace('___', q.choices[q.expected]));
      assert.ok(answer(round, q, q.expected));
      assert.ok(!answer(round, q, q.expected));
      round.index++;
    }
    assert.equal(round.hits, 3);
  }
});

test('clinic · preserve punctuation, case, unrelated text and grammatical questions', () => {
  for (const line of ['Does she work? Can he play? Did he go yesterday?', 'She looks good on stage.',
    'They are married with two children.', 'He and I are here.', 'If I were you, I would go.',
    'An hour later, a university student saw an owl.', 'A book. An apple. Two book clubs.',
    'She has finished her lunch. They were happy.', '我在学习英语。']) assert.deepEqual(diagnose(line), [], line);
  const input = '🍏  A apple!\nShe don’t likes an banana. A apple!';
  const items = diagnose(input);
  assert.equal(correct(input, items), '🍏  An apple!\nShe doesn’t like a banana. An apple!');
  assert.equal(correct(input, [items.at(-1)]), input.replace(/A apple!$/, 'An apple!'));
  assert.throws(() => correct('another sentence', items), /Stale/);
  assert.throws(() => diagnose('x'.repeat(1001)), RangeError);
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('clinic · ' + (lang || 'default English') + ' · check, practice, correct and leave', async () => {
    const app = await start('index', { ui_lang: lang }, { lexicon_list: () => [] });
    await app.id('btn-book').click();
    const button = app.id('lex-clinic');
    assert.ok(button, 'Wordbook clinic entry');
    assert.equal(app.locale(), lang ?? 'en');
    assert.equal(button.textContent, messages.clinicTitle[i]);
    button.click();
    const get = id => app.id('clinic-' + id);
    assert.equal(app.id('view-clinic').hidden, false);
    get('check').click();
    assert.equal(get('status').textContent, messages.clinicEmpty[i]);
    const input = get('input');
    input.value = sample;
    input.oninput();
    get('check').click();
    const list = get('list');
    assert.equal(list.children.length, 3);
    assert.equal(get('preview').textContent, fixed);
    assert.ok(list.children[1].textContent.includes(messages.clinicTime[i]));
    list.children[1].querySelector('.clinic-practice').click();
    assert.equal(get('prompt').textContent, 'She goes to school ___ Monday. I ate an apple.');
    assert.equal(get('topic').textContent, messages.clinicTime[i]);
    for (let n = 0; n < 3; n++) {
      const pick = get('choices').firstElementChild;
      pick.click();
      const feedback = get('feedback').textContent;
      assert.ok(feedback && get('why').textContent);
      pick.click();
      assert.equal(get('feedback').textContent, feedback);
      if (n < 2) get('next').click();
    }
    assert.match(get('progress').textContent, /\/3/);
    get('return').click();
    assert.equal(input.value, sample);
    list.firstElementChild.querySelector('.clinic-apply').click();
    assert.equal(list.children.length, 2);
    get('all').click();
    assert.equal(input.value, fixed);
    assert.equal(get('status').textContent, messages.clinicClear[i]);
    input.value = sample;
    input.oninput();
    get('check').click();
    const stale = list.firstElementChild.querySelector('.clinic-apply');
    input.value = 'A new sentence.';
    input.oninput();
    stale.click();
    assert.equal(input.value, 'A new sentence.');
    assert.equal(list.children.length, 0);
    app.keydown('Escape');
    await flush();
    assert.equal(app.document.activeElement, button);
    assert.equal(input.value, '');
  });
}
