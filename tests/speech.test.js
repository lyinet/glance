const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const { createQueue } = require('../ui/lib/speech.js');
const { guessSpeechLang } = require('../ui/lib/helpers.js');
const messages = require('../ui/lib/messages.js');

function device() {
  const sent = [];
  const host = {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      speak(u) { sent.push(u); },
      cancel() { this.cancels++; },
      cancels: 0,
    },
  };
  return { host, sent, synth: host.speechSynthesis };
}

async function page(ui_lang, config = {}, overrides = {}) {
  const main = await start('index', { ui_lang, ...config }, { retranslate: () => 2, ...overrides });
  const audio = device();
  Object.assign(main.window, audio.host);
  const source = (text, id = 1) => main.emit('glance', { kind: 'source', id, text, mode: 'translate' });
  const delta = (text, id = 1) => main.emit('glance', { kind: 'delta', id, text });
  const done = (targetLang, id = 1, flags = {}) =>
    main.emit('glance', { kind: 'done', id, ms: 1, targetLang, ...flags });
  return { ...main, ...audio, source, delta, done, button: main.id('btn-speak'),
    translation: main.id('btn-speak-translation'), status: main.id('status') };
}

function reader() {
  const audio = device();
  const guesses = [];
  const queue = createQueue({
    host: audio.host, onChange() {}, onError() { assert.fail('speech error'); },
    guessLanguage(text) { guesses.push(text); return guessSpeechLang(text); },
  });
  async function read(text, options) {
    const offset = audio.sent.length;
    queue.start(text, options);
    while (queue.speaking) {
      assert.ok(audio.sent.length - offset <= text.length);
      audio.sent.at(-1).onend();
      await Promise.resolve();
    }
    return audio.sent.slice(offset);
  }
  return { ...audio, guesses, queue, read };
}

test('one utterance at a time, with readable boundaries and a language per sentence', async () => {
  const { source, sent, button, synth } = await page();
  source('  Cost 3.14.  你好！「今日は。」\r\n안녕? Last line.  ');
  button.click();
  const expected = [
    ['Cost 3.14.', 'en-US'], ['你好！', 'zh-CN'], ['「今日は。」', 'ja-JP'],
    ['안녕?', 'ko-KR'], ['Last line.', 'en-US'],
  ];
  for (const [i, [text, lang]] of expected.entries()) {
    assert.equal(sent.length, i + 1);
    assert.equal(sent[i].text, text);
    assert.equal(sent[i].lang, lang);
    assert.equal(button.textContent, 'Stop');
    assert.equal(button['aria-label'], 'Stop reading');
    assert.ok(button.classList.contains('on'));
    const { onend, onerror } = sent[i];
    onend();
    onend();
    await Promise.resolve();
    onerror();
  }
  assert.equal(button.textContent, 'Listen');
  assert.equal(button['aria-label'], 'Read source aloud');
  assert.equal(synth.cancels, 0);
});

const chord = { metaKey: true, shiftKey: true };

test('translation waits for completion, includes the pending tail and ignores late deltas and duplicate done', async () => {
  const { source, delta, done, button, translation, sent, keydown, renderFrame, id } = await page();
  source('Source');
  button.click();
  delta('  第一');
  delta('行。\nNext!  ');
  assert.equal(translation.disabled, true);
  assert.equal(keydown('S', chord), false);
  translation.click();
  assert.equal(sent.length, 1);
  assert.equal(button.textContent, 'Stop');
  done('zh-TW', 0);
  assert.equal(translation.disabled, true);
  done('zh-TW', 1, { cached: true });
  assert.equal(sent.length, 1);
  assert.equal(translation.disabled, false);
  assert.equal(keydown('S', chord), true);
  delta('late');
  done('ja');
  renderFrame();
  assert.equal(id('translation').textContent, '  第一行。\nNext!  ');
  assert.equal(sent[1].text, '第一行。');
  assert.equal(sent[1].lang, 'zh-TW');
  sent[1].onend();
  await Promise.resolve();
  assert.equal(sent[2].text, 'Next!');
  assert.equal(sent[2].lang, 'en-US');
  sent[2].onend();
  await Promise.resolve();
  assert.equal(translation.textContent, 'Read translation');
  source('Blank', 2);
  delta('  \n', 2);
  done('ja', 2);
  assert.equal(translation.disabled, true);
  translation.click();
  assert.equal(sent.length, 3);
});

test('a failed stream stays silent until retry succeeds, then replay never rereads the DOM', async () => {
  const { source, delta, done, emit, translation, id, sent, keydown } = await page();
  source('A');
  delta('Partial');
  emit('glance', { kind: 'error', id: 1, message: 'requestFailed' });
  done('en');
  assert.equal(translation.disabled, true);
  assert.equal(keydown('S', chord), false);
  await id('btn-err-retry').click();
  delta('Old tail');
  done('en');
  assert.equal(translation.disabled, true);
  assert.equal(sent.length, 0);
  delta(' Complete ', 2);
  done('en', 2);
  const node = id('translation');
  assert.equal(node.textContent, ' Complete ');
  Object.defineProperty(node, 'textContent', { get() { assert.fail('read after completion'); } });
  translation.click();
  translation.click();
  translation.click();
  assert.deepEqual(sent.map(u => u.text), ['Complete', 'Complete']);
});

test('same text shares a plan without sharing voices, active buttons or delayed callbacks', async () => {
  const { source, delta, done, button, translation, sent, synth, status, keydown } = await page();
  source('東京。次。');
  delta('東京。次。');
  done('ja');
  button.click();
  const { onerror, onend } = sent[0];
  const before = status.textContent;
  synth.cancel = () => { synth.cancels++; onerror(); onend(); };
  translation.click();
  assert.equal(button.textContent, 'Listen');
  assert.equal(translation.classList.contains('on'), true);
  onend();
  onerror();
  sent[1].onend();
  keydown('s', { metaKey: true });
  await Promise.resolve();
  assert.deepEqual(sent.map(u => u.lang), ['zh-CN', 'ja-JP', 'zh-CN']);
  assert.equal(status.textContent, before);
  assert.equal(button.textContent, 'Stop');
  assert.equal(translation.classList.contains('on'), false);
  assert.equal(synth.cancels, 1);
  button.click();
  assert.equal(synth.cancels, 2);
});

test('resolved targets disambiguate Han and numbers while preserving other scripts and legacy results', async () => {
  const { queue, sent, guesses } = reader();
  for (const [targetLang, han, number] of [
    ['zh-TW', 'zh-TW', 'zh-TW'], ['ja', 'ja-JP', 'ja-JP'], ['ko', 'ko-KR', 'ko-KR'],
    ['zh-CN', 'zh-CN', 'zh-CN'], ['en', 'zh-CN', 'en-US'], [undefined, 'zh-CN', 'en-US'],
  ]) {
    const start = sent.length;
    queue.start('東京。2026! English. 日本語です。한글!', { channel: 'translation', targetLang });
    for (let i = 0; i < 5; i++) {
      sent[start + i].onend();
      await Promise.resolve();
    }
    assert.equal(queue.speaking, false);
    assert.deepEqual(sent.slice(start).map(u => u.lang), [han, number, 'en-US', 'ja-JP', 'ko-KR']);
    assert.equal(guesses.length, 5);
  }
});

test('translation controls are localized, accessible and recover after unavailable or failed speech', async () => {
  for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    const { source, done, translation, button, status, host, window, keydown, sent } = await page(lang);
    source('A');
    done('zh-TW', 1, { fromDictionary: true, localText: '詞。' });
    const original = status.textContent;
    assert.equal(translation.textContent, messages.speakTranslation[i]);
    assert.equal(translation.title, messages.speakTranslationTip[i]);
    assert.equal(translation['aria-label'], messages.speakTranslationLabel[i]);
    assert.equal(translation['aria-keyshortcuts'], 'Meta+Shift+S');
    delete window.SpeechSynthesisUtterance;
    translation.click();
    assert.equal(status.textContent, messages.noSpeech[i]);
    Object.assign(window, host);
    translation.focus();
    keydown('Enter');
    assert.equal(status.textContent, original);
    assert.equal(sent[0].lang, 'zh-TW');
    assert.equal(translation.textContent, messages.stop[i]);
    assert.equal(translation['aria-label'], messages.stopTranslation[i]);
    assert.equal(button.textContent, messages.speak[i]);
    sent[0].onerror();
    assert.equal(status.textContent, messages.speechFailed[i]);
    assert.equal(translation.textContent, messages.speakTranslation[i]);
    keydown('S', chord);
    keydown('S', { ...chord, repeat: true });
    assert.equal(status.textContent, original);
    assert.equal(sent.length, 2);
    assert.equal(translation.textContent, messages.stop[i]);
    keydown('S', chord);
    assert.equal(translation.textContent, messages.speakTranslation[i]);
  }
});

test('playback only updates the affected button and preserves the registered shortcut', async () => {
  for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    const { source, done, button, translation, sent } =
      await page(lang, { hotkey_capture: 'Shift+Cmd+S' });
    source('Source.');
    done('ja', 1, { localText: '東京駅。' });
    const writes = [];
    for (const node of [button, translation]) {
      const set = node.setAttribute;
      node.setAttribute = (name, value) => {
        writes.push([node === button ? 'source' : 'translation', name]);
        set.call(node, name, value);
      };
    }
    button.click();
    assert.deepEqual(writes.splice(0), [['source', 'aria-label']]);
    assert.equal(button.title, messages.stopReading[i]);
    translation.click();
    assert.deepEqual(writes.splice(0), [['source', 'aria-label'], ['translation', 'aria-label']]);
    assert.equal(button.title, messages.speakTip[i]);
    assert.equal(translation.title, messages.stopTranslation[i]);
    sent[1].onend();
    await Promise.resolve();
    assert.deepEqual(writes, [['translation', 'aria-label']]);
    assert.equal(translation.title, messages.speakTranslationLabel[i]);
    assert.ok(!translation['aria-keyshortcuts']);
  }
});

test('translation shortcut yields to input, composition, other views and existing global assignments', async () => {
  const { source, delta, done, id, keydown, sent, emit } = await page();
  source('A');
  delta('B');
  done('en');
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { altKey: true }, { ctrlKey: true }]) {
    assert.equal(keydown('S', { ...chord, ...flags }), false);
  }
  id('btn-edit').click();
  assert.equal(keydown('S', chord), false);
  id('btn-edit').click();
  await emit('open-settings');
  assert.equal(keydown('S', chord), false);
  assert.equal(sent.length, 0);
  const bound = await page('en', { hotkey_capture: 'Shift+Cmd+S' });
  bound.source('A');
  bound.delta('B');
  bound.done('en');
  assert.equal(bound.keydown('S', chord), false);
  assert.equal(bound.translation.title, messages.speakTranslationLabel[0]);
  assert.ok(!bound.translation['aria-keyshortcuts']);
  bound.translation.click();
  assert.equal(bound.sent.length, 1);
});

test('switching cards, errors, editing, hiding and same-source retranslation cancel result speech', async () => {
  const { source, delta, done, translation, synth, sent, id, emit, document, window } = await page();
  let n = 2;
  for (const action of [
    () => id('btn-mode').click(),
    () => id('btn-explain').click(),
    () => emit('glance', { kind: 'error', id: n, message: 'requestFailed' }),
    () => emit('glance', { kind: 'recognizing', id: ++n }),
    () => source('Other', ++n),
    () => { id('btn-edit').click(); id('source').oninput(); },
    () => { document.hidden = true; document.dispatchEvent({ type: 'visibilitychange' }); document.hidden = false; },
    () => window.dispatchEvent({ type: 'pagehide' }),
    () => id('btn-close').click(),
    () => emit('open-settings'),
  ]) {
    source('Original', ++n);
    delta('Result. More.', n);
    done('en', n);
    translation.click();
    const { onend, onerror } = sent.at(-1);
    const before = synth.cancels;
    await action();
    onend();
    onerror();
    await Promise.resolve();
    assert.equal(synth.cancels, before + 1);
    assert.equal(translation.textContent, 'Read translation');
    assert.equal(sent.length, synth.cancels);
  }
});

test('back restores the target of a finished sentence but never speaks a partial snapshot', async () => {
  for (const complete of [true, false]) {
    const { source, delta, done, translation, id, sent } = await page();
    source('Tokyo station');
    delta('東京駅');
    if (complete) done('ja');
    id('source-view').querySelector('.w').click();
    await Promise.resolve();
    assert.equal(translation.disabled, true);
    id('btn-back').click();
    done('ko', 2);
    assert.equal(id('btn-copy').disabled, false);
    assert.equal(translation.disabled, !complete);
    translation.click();
    assert.equal(sent.length, complete ? 1 : 0);
    if (complete) assert.equal(sent[0].lang, 'ja-JP');
  }
});

test('manually reopened history estimates the language independently of the previous card', async () => {
  const { source, delta, done, translation, emit, id, sent } = await page('en', {}, {
    lexicon_list: () => [],
    history_list: () => ({ revision: 1, entries: [
      { id: '1', source: 'Earlier', result: '東京', mode: 'translate', app: '', ts: 1 },
    ] }),
  });
  source('Now');
  delta('東京');
  done('ja');
  translation.click();
  await emit('open-lexicon');
  await id('tab-history').click();
  id('lex-list').firstElementChild.querySelector('.h-act').click();
  translation.click();
  assert.deepEqual(sent.map(u => u.lang), ['ja-JP', 'zh-CN']);
});

test('long words keep graphemes intact, soft breaks prefer complete words and skip blank runs', async () => {
  const { read } = reader();
  for (const grapheme of ['🍐', 'e\u0301', ',\u0301', '👩‍💻', '🇹🇼', 'a' + '\u0301'.repeat(240)]) {
    const prefix = '字'.repeat(219);
    const input = prefix + grapheme + '尾'.repeat(222);
    const parts = await read(input);
    assert.equal(parts[0].text, prefix);
    assert.ok(parts[1].text.startsWith(grapheme));
    assert.equal(parts.map(p => p.text).join(''), input);
    assert.ok(parts.every(p => p.text.length <= 220 || p.text === grapheme));
  }
  const words = await read('hello '.repeat(250) + '\n'.repeat(450) + 'end');
  assert.ok(words.every(p => p.text && p.text.length <= 220));
  assert.equal(words.map(p => p.text).join(' '), 'hello '.repeat(250) + 'end');
});

test('quoted sentence boundaries survive replay and keep adjacent combining marks intact', async () => {
  const { read } = reader();
  const parts = ['「東京駅。」', '“Ready?”', '『はい！』', '（출발！）', '‘Done!’'];
  const text = parts.join(' ') + '\n\n' + parts.join(' ');
  for (let pass = 0; pass < 2; pass++) {
    assert.deepEqual((await read(text)).map(u => u.text), [...parts, ...parts]);
  }
  for (const quote of ['」', '』', '”', '’', '）']) {
    const attached = quote + '\u0301尾';
    assert.deepEqual((await read('駅。' + attached)).map(u => u.text), ['駅。', attached]);
  }
});

test('ASCII punctuation runs keep every mark and require a boundary after closing quotes', async () => {
  const { read } = reader();
  const lines = ['Chapter 1' + '.'.repeat(96) + '17', 'Version 3.14...?!")', 'Really?!’yes...!', 'End.'];
  const text = lines[0] + '\r\n' + lines.slice(1).join(' ');
  for (let pass = 0; pass < 2; pass++) {
    assert.deepEqual((await read(text)).map(u => u.text), lines);
  }
  const word = 'x'.repeat(214) + '?!';
  const full = 'Ref ' + word;
  for (const [suffix, expected] of [
    [' Next.', [full, 'Next.']],
    ['” Next.', ['Ref', word + '”', 'Next.']],
    ['5 Next.', ['Ref', word + '5', 'Next.']],
    ['! Next.', ['Ref', word + '!', 'Next.']],
  ]) {
    assert.deepEqual((await read(full + suffix)).map(u => u.text), expected);
  }
});

test('sentence ends and soft breaks after CJK prefixes survive successive windows', async () => {
  const { read } = reader();
  const first = '湖'.repeat(115) + '，' + '한'.repeat(90) + '。';
  const second = 'あ'.repeat(106) + '、';
  const last = '湖'.repeat(220);
  const text = first + second + last + '！尾';
  assert.deepEqual((await read(text)).map(u => u.text), [first, second, last, '！', '尾']);
  for (const length of [211, 212, 219]) {
    const clause = '湖'.repeat(length) + '，';
    assert.deepEqual((await read(clause + last)).map(u => u.text), [clause, last]);
  }
});

test('the 220-unit lookahead distinguishes CJK runs, soft breaks and decimal points', async () => {
  const { read } = reader();
  const run = '湖あ한'.repeat(147);
  assert.deepEqual((await read(run)).map(u => u.text), [run.slice(0, 220), run.slice(220, 440), run.slice(440)]);
  const prefix = 'word ' + '湖'.repeat(213) + '3.';
  assert.deepEqual((await read(prefix + '1')).map(u => u.text), ['word', prefix.slice(5) + '1']);
  assert.deepEqual((await read(prefix + ' End.')).map(u => u.text), [prefix, 'End.']);
});

test('soft breaks use the last separator through unit 220, never the lookahead', async () => {
  const { read } = reader();
  for (const [position, separator] of [
    [12, ','], [211, '、'], [212, '；'], [213, '：'], [214, '，'], [219, '\u00a0'], [220, ' '],
  ]) {
    const first = 'Ref ' + '湖'.repeat(position - 5) + separator;
    const rest = '文'.repeat(220 - position) + '，尾';
    const text = first + rest;
    for (let pass = 0; pass < 2; pass++) {
      assert.deepEqual((await read(text)).map(u => u.text), [first.trim(), rest]);
    }
  }
  const solid = 'a'.repeat(220);
  assert.deepEqual((await read(solid + '；尾')).map(u => u.text), [solid, '；尾']);
  const tail = 'b'.repeat(212) + ',A;B，C、D尾';
  assert.deepEqual((await read(tail)).map(u => u.text), [tail.slice(0, 219), 'D尾']);
});

test('earlier soft breaks keep the last eligible separator even when the lookahead is another break', async () => {
  const { read } = reader();
  for (const prefix of ['first;second', '湖、山，河\u2028岸\u2029桥', 'one two three '.repeat(14)]) {
    for (const mark of [',', ';', '，', '、', '；', '：', '\t', '\u00a0', '\u2028', '\u2029', '\ufeff']) {
      const first = prefix + mark;
      const rest = 'a'.repeat(220 - first.length) + '，尾';
      assert.deepEqual((await read(first + rest)).map(u => u.text), [first.trim(), rest]);
    }
  }
  for (const second of [109, 110, 111]) {
    const start = 'a,b'.padEnd(second - 1, 'x') + ';';
    for (const position of [second, 211, 212, 213]) {
      const first = position === second ? start : start.padEnd(position - 1, 'x') + '，';
      const rest = 'y'.repeat(220 - position);
      assert.deepEqual((await read(first + rest + '\nEnd.')).map(u => u.text), [first, rest, 'End.']);
    }
  }
});

test('dense separators preserve a combining mark through cancellation and translated replay', async () => {
  const { queue, sent, read, guesses } = reader();
  const prefix = '山、川，湖；岸'.repeat(24);
  const tail = '：\u0301' + '桥'.repeat(100);
  const text = prefix + tail;
  queue.start(text);
  assert.equal(sent[0].text, prefix);
  queue.stop();
  assert.deepEqual(guesses, [prefix]);
  for (const [options, lang] of [[{ channel: 'translation', targetLang: 'zh-TW' }, 'zh-TW'], [{}, 'zh-CN']]) {
    const parts = await read(text, options);
    assert.deepEqual(parts.map(u => [u.text, u.lang]), [[prefix, lang], [tail, lang]]);
    assert.deepEqual(guesses, [prefix, tail]);
  }
});

test('fullwidth soft punctuation keeps graphemes on both sides of a noninitial cut', async () => {
  const { read } = reader();
  const prefix = '湖'.repeat(219);
  for (const mark of ['，', '；', '：']) {
    for (const cluster of [mark + '\u0301', '\u0600' + mark]) {
      const text = '开头。' + prefix + cluster + '尾巴';
      const parts = await read(text);
      assert.deepEqual(parts.map(u => u.text), ['开头。', prefix, cluster + '尾巴']);
    }
  }
});

test('typographic spaces and fullwidth labels defer grapheme indexing until a complex cut', async (t) => {
  const { read } = reader();
  const segment = t.mock.method(Intl.Segmenter.prototype, 'segment');
  const spaces = '\t\n\v\f\r \u00a0\u1680\u2000\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  const text = Array.from(spaces, space => 'Ａ。' + space + '０。').join('');
  const parts = await read(text);
  assert.deepEqual(parts.map(u => u.text), Array.from(spaces, () => ['Ａ。', '０。']).flat());
  assert.equal(segment.mock.callCount(), 0);
  await read(text + 'e\u0301。' + '湖'.repeat(219) + 'Ａ\u0301');
  assert.equal(segment.mock.callCount(), 1);

  // Trimming hides a split inside CRLF, so check that the cut reached the segmenter.
  const prefix = '湖'.repeat(219);
  const lines = await read(prefix + '\r\nＢ。');
  assert.deepEqual(lines.map(u => u.text), [prefix, 'Ｂ。']);
  assert.equal(segment.mock.callCount(), 2);
});

test('spacing and fullwidth labels survive a cancelled read and a change of voice', async () => {
  const { queue, read, sent, guesses } = reader();
  const text = 'Ready.\u00a0２０２６年。\u3000Ａ棟です！\tＢ区。\u202f１２３';
  const expected = ['Ready.', '２０２６年。', 'Ａ棟です！', 'Ｂ区。', '１２３'];
  queue.start(text);
  queue.stop();
  assert.equal(sent[0].onend, null);
  assert.deepEqual(guesses, expected.slice(0, 1));
  const translated = await read(text, { channel: 'translation', targetLang: 'zh-TW' });
  assert.deepEqual(translated.map(u => u.text), expected);
  assert.deepEqual(translated.map(u => u.lang), ['en-US', 'zh-TW', 'ja-JP', 'zh-TW', 'zh-TW']);
  const original = await read(text);
  assert.deepEqual(original.map(u => u.text), expected);
  assert.deepEqual(original.map(u => u.lang), ['en-US', 'zh-CN', 'ja-JP', 'zh-CN', 'en-US']);
  assert.deepEqual(guesses, expected);
});

test('fullwidth cuts keep combining and halfwidth voicing marks and prepended characters together', async () => {
  const { read } = reader();
  const prefix = '湖'.repeat(219);
  for (const cluster of ['Ａ\u0301', '～\u3099', '５\uff9e', 'Ｚ\uff9f', '—\u0301', '》\ufe00',
    'Ａ\u200d', 'Ａ\u302a', '\u0600《', '\u0600Ａ', '\u0600\u3000']) {
    const tail = cluster + '尾巴';
    const parts = await read('始。' + prefix + tail);
    assert.deepEqual(parts.map(u => u.text), ['始。', prefix, tail]);
  }
});

test('halfwidth kana and punctuation skip grapheme indexing at simple cuts', async (t) => {
  const { read } = reader();
  const segment = t.mock.method(Intl.Segmenter.prototype, 'segment');
  const notices = ['駅の案内。', '｢特急｣は通過します。', 'ﾊﾞｽは東口です。'];
  const parts = await read(notices.join(''));
  assert.deepEqual(parts.map(u => [u.text, u.lang]), notices.map(s => [s, 'ja-JP']));
  const prefix = 'あ'.repeat(219);
  for (const [left, right] of [['｡', 'ﾝ'], ['ﾝ', '🚉駅'], ['、', 'ﾊﾟｽ']]) {
    const text = prefix + left + right;
    assert.deepEqual((await read(text)).map(u => u.text), [prefix + left, right]);
  }
  assert.equal(segment.mock.callCount(), 0);
});

test('halfwidth kana stay with voicing marks and prepended characters at the limit', async () => {
  const { read } = reader();
  const prefix = 'あ'.repeat(219);
  for (const cluster of ['ｶﾞ', 'ﾊﾟ', 'ﾝ\u3099', '｡\u0301', '\u0600ﾊ']) {
    const tail = cluster + 'です。';
    const parts = await read('始。' + prefix + tail);
    assert.deepEqual(parts.map(u => u.text), ['始。', prefix, tail]);
  }
});

test('circled steps skip grapheme indexing and keep their text on translated replay', async (t) => {
  const { read, guesses } = reader();
  const segment = t.mock.method(Intl.Segmenter.prototype, 'segment');
  const steps = Array.from('①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳', n => n + '向前走。');
  const text = steps.join('');
  const source = await read(text);
  const replay = await read(text, { channel: 'translation', targetLang: 'zh-TW' });
  assert.deepEqual(source.map(u => [u.text, u.lang]), steps.map(s => [s, 'zh-CN']));
  assert.deepEqual(replay.map(u => [u.text, u.lang]), steps.map(s => [s, 'zh-TW']));
  assert.deepEqual(guesses, steps);
  const prefix = '湖'.repeat(219);
  for (const [left, right] of [['湖', '⑳终点'], ['，', '①起点']]) {
    assert.deepEqual((await read(prefix + left + right)).map(u => u.text), [prefix + left, right]);
  }
  assert.equal(segment.mock.callCount(), 0);
});

test('circled numbers stay with combining marks and prepended characters at the limit', async () => {
  const { read } = reader();
  const prefix = '湖'.repeat(219);
  for (const cluster of ['①\u0301', '⑩\u20dd', '⑳\ufe0f', '⑳\u200d', '\u0600①']) {
    const tail = cluster + '终点。';
    const parts = await read('起点。' + prefix + tail);
    assert.deepEqual(parts.map(u => u.text), ['起点。', prefix, tail]);
  }
});

test('Russian word starts after a soft break skip indexing and keep the fallback voice on replay', async (t) => {
  const { read, guesses } = reader();
  const segment = t.mock.method(Intl.Segmenter.prototype, 'segment');
  const prefix = 'я'.repeat(216);
  const letters = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';
  for (const letter of letters + letters.toLowerCase()) {
    // The second space is at 221, outside the first chunk.
    const tail = letter + 'ир у озера.';
    const text = prefix + ' ' + tail;
    const expected = [[prefix, 'en-US'], [tail, 'en-US']];
    const source = await read(text);
    const replay = await read(text, { channel: 'translation', targetLang: 'zh-TW' });
    assert.deepEqual(source.map(u => [u.text, u.lang]), expected);
    assert.deepEqual(replay.map(u => [u.text, u.lang]), expected);
    assert.deepEqual(guesses.splice(0), [prefix, tail]);
  }
  assert.equal(segment.mock.callCount(), 0);
});

test('Russian letters keep combining marks and prepended characters across a hard cut', async () => {
  const { read } = reader();
  const prefix = '湖'.repeat(219);
  for (const cluster of ['е\u0308', 'И\u0306', 'ё\u0301', 'я\u0483', '\u0600Ё']) {
    const tail = cluster + ' конец.';
    const parts = await read('起点。' + prefix + tail);
    assert.deepEqual(parts.map(u => u.text), ['起点。', prefix, tail]);
  }
});

test('icons and flags after simple cuts keep their full text without indexing graphemes', async (t) => {
  const { read } = reader();
  const segment = t.mock.method(Intl.Segmenter.prototype, 'segment');
  const parts = ['始。', '🌤️晴れ。', '👩🏽‍🚀出发！', '🇰🇷도착。', '☕休息。'];
  assert.deepEqual((await read(parts.join(''))).map(u => u.text), parts);
  const prefix = '湖'.repeat(220);
  for (const [left, right] of [[prefix, '🇯🇵東京'], [prefix.slice(1) + ' ', '👨‍👩‍👧出行']]) {
    assert.deepEqual((await read(left + right)).map(u => u.text), [left.trim(), right]);
  }
  assert.equal(segment.mock.callCount(), 0);
  // A modifier extends even a plain character. A later valid icon must not match here.
  const tail = 'A🏽。🇯🇵東京';
  assert.deepEqual((await read(prefix.slice(1) + tail)).map(u => u.text), [prefix.slice(1), 'A🏽。', '🇯🇵東京']);
  assert.equal(segment.mock.callCount(), 1);
});

test('a cut inside an icon, flag or prepended sequence still uses the whole grapheme', async () => {
  const { read } = reader();
  for (const [left, right] of [['👩🏽‍', '🚀'], ['🇯', '🇵'], ['\u0600', '☕'], ['\u0600', '🇰🇷'],
    ['👋', '🏽'], ['❤', '\ufe0f'], ['1', '\ufe0f\u20e3'], ['\ud83c', '\udf08']]) {
    const prefix = '湖'.repeat(220 - left.length);
    const tail = left + right + '出发';
    const parts = await read('始。' + prefix + tail);
    assert.deepEqual(parts.map(u => u.text), ['始。', prefix, tail]);
  }
});

test('a cancelled icon list reuses the prefix and switches voice on each replay', async () => {
  const { queue, read, sent, guesses } = reader();
  const parts = ['🇯🇵東京。', '🚉駅です！', '🇰🇷서울。', '👨‍👩‍👧集合。'];
  const text = parts.join('');
  queue.start(text);
  queue.stop();
  assert.equal(sent[0].onend, null);
  assert.deepEqual(guesses, parts.slice(0, 1));
  const translated = await read(text, { channel: 'translation', targetLang: 'zh-TW' });
  assert.deepEqual(translated.map(u => u.text), parts);
  assert.deepEqual(translated.map(u => u.lang), ['zh-TW', 'ja-JP', 'ko-KR', 'zh-TW']);
  const original = await read(text);
  assert.deepEqual(original.map(u => u.text), parts);
  assert.deepEqual(original.map(u => u.lang), ['zh-CN', 'ja-JP', 'ko-KR', 'zh-CN']);
  assert.deepEqual(guesses, parts);
});

test('long runs still respect combining kana, Hangul clusters and adjacent separators', async () => {
  const { read } = reader();
  const prefix = '湖'.repeat(219);
  for (const cluster of ['は\u3099', '가\ud7cb']) {
    const tail = cluster + '岸'.repeat(218);
    const parts = await read(prefix + tail);
    assert.deepEqual(parts.map(u => u.text), [prefix, tail]);
  }
  for (const separator of ['\u3000', '\ufeff', '、', '，', '；', '：']) {
    const start = '湖'.repeat(110) + separator;
    assert.deepEqual((await read(start + prefix)).map(u => u.text), [start.trim(), prefix]);
  }
});

test('late kana wins over Hangul and only Han switches voice on cached translation replay', async () => {
  const { read, guesses } = reader();
  const prefix = '湖'.repeat(218);
  const chunks = ['汉字', '한字', '한あ', 'あ한'].map(suffix => prefix + suffix);
  const text = chunks.join('');
  for (const targetLang of [undefined, 'zh-TW']) {
    const parts = await read(text, targetLang ? { channel: 'translation', targetLang } : undefined);
    assert.deepEqual(parts.map(u => u.text), chunks);
    assert.deepEqual(parts.map(u => u.lang), [targetLang || 'zh-CN', 'ko-KR', 'ja-JP', 'ja-JP']);
    assert.deepEqual(guesses, chunks);
  }
});

test('interrupted plans are lazy, resume planning on replay and never reuse utterances', async () => {
  const { queue, guesses, sent, read } = reader();
  queue.start('First. Second.');
  assert.deepEqual(guesses, ['First.']);
  const old = sent[0];
  queue.stop();
  const replay = await read('First. Second.');
  assert.notEqual(old, replay[0]);
  assert.deepEqual(guesses, ['First.', 'Second.']);
  await read('First. Second.');
  assert.equal(guesses.length, 2);
  await read('first. Second.');
  assert.equal(guesses.length, 4);
});

test('cached repeated segments reuse language detection while preserving every utterance', async () => {
  const { read, guesses } = reader();
  const text = '湖'.repeat(8000);
  const parts = await read(text);
  assert.equal(parts.length, 37);
  assert.deepEqual(guesses, ['湖'.repeat(220), '湖'.repeat(80)]);
  const replay = await read(text);
  assert.equal(guesses.length, 2);
  for (const batch of [parts, replay]) {
    assert.equal(batch.length, 37);
    assert.equal(batch.map(u => u.text).join(''), text);
    assert.ok(batch.every(u => u.lang === 'zh-CN' && u.onend === null && u.onerror === null));
  }
  assert.equal(new Set([...parts, ...replay]).size, 74);
});

test('language reuse starts strictly above eight chunks measured in UTF-16 units', async () => {
  const chunk = '🌊'.repeat(110);
  for (const suffix of ['', '!']) {
    const { read, guesses } = reader();
    const text = chunk.repeat(8) + suffix;
    const parts = await read(text);
    assert.equal(parts.map(u => u.text).join(''), text);
    assert.deepEqual(guesses, suffix ? [chunk, suffix] : Array(8).fill(chunk));
  }
});

test('extending an interrupted plan reuses only the last identical segment, never its target voice', async () => {
  const { queue, sent, read, guesses } = reader();
  const han = '湖'.repeat(220);
  const kana = han.slice(0, 110) + 'あ' + han.slice(111);
  const text = han.repeat(3) + kana.repeat(3) + han.repeat(3);
  queue.start(text, { channel: 'translation', targetLang: 'zh-TW' });
  assert.equal(sent[0].lang, 'zh-TW');
  assert.deepEqual(guesses, [han]);
  queue.stop();

  const source = await read(text);
  assert.deepEqual(guesses.map(s => s[110]), ['湖', 'あ', '湖']);
  const result = await read(text, { channel: 'translation', targetLang: 'ko' });
  assert.equal(guesses.length, 3);
  for (const [batch, voice] of [[source, 'zh-CN'], [result, 'ko-KR']]) {
    assert.equal(batch.map(u => u.text).join(''), text);
    assert.deepEqual(batch.map(u => u.lang), [voice, voice, voice, 'ja-JP', 'ja-JP', 'ja-JP', voice, voice, voice]);
  }
});

test('blank lines between repeated sentences neither speak nor reset the last spoken language', async () => {
  const { read, guesses } = reader();
  const sentence = '湖'.repeat(199) + '。';
  const lines = Array(9).fill(sentence);
  const parts = await read(lines.join('\n\n'));
  assert.deepEqual(parts.map(u => u.text), lines);
  assert.deepEqual(guesses, [sentence]);
});

test('line breaks preserve adjacent emoji, accents and scripts on source and translated replay', async () => {
  const { read, guesses } = reader();
  const lines = ['Été.', '👩‍💻 東京駅。', 'は\u3099す', '한글！', '\u0301tail', '🇹🇼'];
  for (const separator of ['\n', '\r', '\r\n', '\n\r\n\r']) {
    guesses.length = 0;
    const text = separator + lines.join(separator) + separator;
    const source = await read(text);
    assert.deepEqual(source.map(u => u.text), lines);
    assert.deepEqual(source.map(u => u.lang), ['en-US', 'zh-CN', 'ja-JP', 'ko-KR', 'en-US', 'en-US']);
    const replay = await read(text, { channel: 'translation', targetLang: 'zh-TW' });
    assert.deepEqual(replay.map(u => u.text), lines);
    assert.deepEqual(replay.map(u => u.lang), ['en-US', 'zh-TW', 'ja-JP', 'ko-KR', 'en-US', 'zh-TW']);
    assert.deepEqual(guesses, lines);
  }
});

test('CRLF at the 220-unit limit preserves the next line and its grapheme boundaries', async () => {
  const { read } = reader();
  const next = '🔹' + '字'.repeat(217);
  const tail = 'e\u0301nd';
  for (const length of [218, 219, 220]) {
    const first = '湖'.repeat(length);
    const text = first + '\r\n' + next + tail;
    assert.deepEqual((await read(text)).map(u => u.text), [first, next, tail]);
  }
});

test('resuming after blank lines still counts indentation toward the next word boundary', async () => {
  const { queue, read, guesses } = reader();
  const word = 'x'.repeat(214);
  // With the leading space, the space after the long word is lookahead only.
  const text = 'First.\r\n\r\n lake ' + word + ' y\r\n';
  queue.start(text);
  queue.stop();
  assert.deepEqual(guesses, ['First.']);
  const expected = ['First.', 'lake', word + ' y'];
  for (let pass = 0; pass < 2; pass++) {
    assert.deepEqual((await read(text)).map(u => u.text), expected);
    assert.deepEqual(guesses, expected);
  }
});

test('eight-entry LRU refreshes hits, bypasses oversized text and releases plans on clear', async () => {
  const { read, guesses, queue } = reader();
  for (let i = 0; i < 8; i++) await read(String(i));
  await read('0');
  await read('8');
  await read('0');
  await read('1');
  assert.deepEqual(guesses, [...'0123456781']);
  queue.clear();
  await read('1');
  assert.equal(guesses.length, 11);
  for (const size of [8192, 8193]) {
    const input = '文'.repeat(size);
    const cold = guesses.length;
    const count = (await read(input)).length;
    const before = guesses.length;
    assert.equal(before - cold, size > 8192 ? count : 2);
    await read(input);
    assert.equal(guesses.length - before, size > 8192 ? count : 0);
  }
});

test('a synchronous error followed by a throw cannot cancel the replacement job', async () => {
  const { host, sent, synth } = device();
  let errors = 0;
  const queue = createQueue({
    host, guessLanguage: guessSpeechLang, onChange() {},
    onError() {
      errors++;
      if (errors === 1) queue.start('2026! Αθήνα.', { channel: 'translation', targetLang: 'ko' });
    },
  });
  const speak = synth.speak;
  synth.speak = u => {
    synth.speak = speak;
    u.onerror();
    throw new Error('device unavailable');
  };
  queue.start('2026! Αθήνα.', { channel: 'translation', targetLang: 'ja' });
  assert.equal(errors, 1);
  assert.equal(queue.channel, 'translation');
  assert.equal(sent[0].lang, 'ko-KR');
  sent[0].onend();
  await Promise.resolve();
  assert.equal(sent[1].lang, 'en-US');
  sent[1].onend();
  await Promise.resolve();
  assert.equal(queue.speaking, false);
  assert.equal(synth.cancels, 0);
});

test('cancel, delayed callbacks and stopping between segments cannot restart or end another read', async () => {
  const { button, sent, source, synth, status } = await page();
  source('One. Two.');
  button.click();
  const { onend, onerror } = sent[0];
  synth.cancel = () => { onerror(); onend(); };
  button.click();
  button.click();
  const label = status.textContent;
  onerror();
  onend();
  await Promise.resolve();
  assert.equal(status.textContent, label);
  assert.equal(button.textContent, 'Stop');
  sent[1].onend();
  button.click();
  await Promise.resolve();
  assert.equal(sent.length, 2);
  assert.equal(button.textContent, 'Listen');
});

test('new source, recognition, word lookup and return, editing, hiding and view changes stop speech', async () => {
  const { button, source, id, emit, sent, synth, document } = await page();
  source('One. Two.');
  button.click();
  source('Older', 0);
  assert.equal(synth.cancels, 0);
  id('source-view').querySelector('.w').click();
  assert.equal(synth.cancels, 1);
  button.click();
  id('btn-back').click();
  assert.equal(synth.cancels, 2);
  button.click();
  id('btn-edit').click();
  const editor = id('source');
  editor.value = 'New text';
  editor.oninput();
  assert.equal(synth.cancels, 3);
  button.click();
  assert.equal(sent.at(-1).text, 'New text');
  id('btn-edit').click();
  assert.equal(synth.cancels, 4);
  let requestId = 2;
  for (const action of [
    () => source('Next.', ++requestId),
    () => { document.hidden = true; document.dispatchEvent({ type: 'visibilitychange' }); document.hidden = false; },
    () => id('btn-close').click(),
    () => emit('glance', { kind: 'recognizing', id: ++requestId }),
    () => emit('open-settings'),
  ]) {
    source('Read this.', ++requestId);
    button.click();
    const before = synth.cancels;
    await action();
    assert.equal(synth.cancels, before + 1);
    assert.equal(button.textContent, 'Listen');
  }
});

test('⌘S toggles once per press, even with synchronous end or error callbacks', async () => {
  const { button, source, document, synth, sent } = await page();
  const press = repeat => document.dispatchEvent({ type: 'keydown', key: 's', metaKey: true, repeat, preventDefault() {} });
  source('Read. Again.');
  press(false);
  press(true);
  assert.equal(button.textContent, 'Stop');
  press(false);
  assert.equal(button.textContent, 'Listen');
  assert.equal(sent.length, 1);
  synth.speak = u => u.onend();
  button.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(button.textContent, 'Listen');
  synth.speak = u => u.onerror();
  button.click();
  assert.equal(button.textContent, 'Listen');
});

test('English default and both Chinese variants report unavailable, empty and failed speech and recover on retry', async () => {
  for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    const { window, button, source, sent, host, synth, status } = await page(locale);
    source('  ');
    button.click();
    assert.equal(status.textContent, messages.noSource[i]);
    source('One. Two.');
    const original = status.textContent;
    delete window.speechSynthesis;
    button.click();
    assert.equal(status.textContent, messages.noSpeech[i]);
    Object.assign(window, host);
    button.click();
    assert.equal(status.textContent, original);
    assert.equal(button.textContent, messages.stop[i]);
    sent[0].onerror();
    await Promise.resolve();
    assert.equal(sent.length, 1);
    assert.equal(status.textContent, messages.speechFailed[i]);
    assert.equal(button.textContent, messages.speak[i]);
    const speak = synth.speak;
    synth.speak = synth.cancel = () => { throw new Error('device unavailable'); };
    button.click();
    assert.equal(status.textContent, messages.speechFailed[i]);
    assert.equal(button.textContent, messages.speak[i]);
    synth.speak = speak;
    button.click();
    assert.equal(status.textContent, original);
    assert.equal(button['aria-label'], messages.stopReading[i]);
    button.click();
  }
});
