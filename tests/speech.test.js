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

async function page(ui_lang) {
  const main = await start('index', { ui_lang }, { retranslate: () => 2 });
  const audio = device();
  Object.assign(main.window, audio.host);
  const source = (text, id = 1) => main.emit('glance', { kind: 'source', id, text, mode: 'translate' });
  return { ...main, ...audio, source, button: main.id('btn-speak'), status: main.id('status') };
}

function reader() {
  const audio = device();
  const guesses = [];
  const queue = createQueue({
    host: audio.host, onChange() {}, onError() { assert.fail('speech error'); },
    guessLanguage(text) { guesses.push(text); return guessSpeechLang(text); },
  });
  async function read(text) {
    const offset = audio.sent.length;
    queue.start(text);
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
    const count = (await read(input)).length;
    const before = guesses.length;
    await read(input);
    assert.equal(guesses.length - before, size > 8192 ? count : 0);
  }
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
