const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const sentence = 'At dawn, we reached the harbor.';
const gap = 'At dawn, we reached the ____.';
const rates = { slow: 0.75, normal: 1, fast: 1.25 };
function round(mode = 'meaning') {
  const question = mode === 'meaning'
    ? { cue: 'harbor', choices: ['portable light', 'sheltered port', 'warm cover'] }
    : { cue: gap, choices: ['blanket', 'harbor', 'lantern'] };
  return { mode, id: mode + '-1', questions: [question], score: { correct: 2, total: 5 } };
}

function receipt({ index, choice }) {
  return { index, choice, expected: 1, correct: choice === 1, word: 'harbor', meaning: 'sheltered port',
    score: { correct: 2 + Number(choice === 1), total: 6 } };
}

function today() {
  return {
    as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: 1,
    items: [{ word: 'harbor', interval_days: 1, due: 2 }],
    round: {
      progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
      cards: [{ word: 'harbor', gloss: 'sheltered port', definition: 'n. sheltered port',
        encounters: 1, added: 1, sightings: [], preview: { again: 1, hard: 2, good: 3, easy: 4 } }],
    },
  };
}

async function open({ ui_lang, audio = true, overrides = {}, browser = {} } = {}) {
  const sent = [], requests = [], answers = [], modes = [];
  const device = audio ? {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: { speak: u => sent.push(u), cancels: 0, cancel() { this.cancels++; } },
  } : {};
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    listening_round: ({ mode }) => { modes.push(mode); return round(mode); },
    listening_playback: args => {
      requests.push(structuredClone(args));
      return { text: sentence, rate: rates[args.speed] };
    },
    answer_listening: args => { answers.push(structuredClone(args)); return receipt(args); },
    echo_today: today,
    ...overrides,
  }, undefined, undefined, { ...device, ...browser });
  const { id } = app;
  await id('btn-book').click();
  assert.equal(id('view-lexicon').hidden, false);
  await id('lex-listening').click();
  assert.equal(id('view-listening').hidden, false);
  for (const other of ['lexicon', 'collocation', 'sentence', 'review']) assert.ok(id('view-' + other).hidden);
  return { ...app, get: name => id('listening-' + name), sent, requests, answers, modes };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('sentence listening · ' + (lang || 'default English') + ' · both modes, feedback, scores and a playable queue', async () => {
    const { id, get, keydown, locale, sent, requests, answers, modes, document } = await open({ ui_lang: lang });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-listening').textContent, messages.listeningTitle[i]);
    assert.equal(get('task').textContent, messages.listeningMeaningTask[i].replace('{word}', 'harbor'));
    assert.equal(document.activeElement, get('play'));
    assert.equal(get('choices').hidden, true);
    assert.equal(get('transcript').textContent, '');
    keydown('1');
    await get('play').click();
    assert.deepEqual(requests[0], { id: 'meaning-1', index: 0, speed: 'normal' });
    assert.equal(sent[0].text, sentence);
    assert.equal(sent[0].rate, 1);
    assert.equal(sent[0].lang, 'en-US');
    assert.equal(get('channel').textContent, '');
    assert.equal(get('transcript').textContent, '');
    keydown('2');
    sent[0].onend();
    await flush();
    assert.equal(document.activeElement, get(0));
    assert.equal(get('choices').hidden, false);
    assert.equal(get(1).lastElementChild.textContent, 'sheltered port');
    keydown('2', { repeat: true });
    keydown('2', { isComposing: true });
    assert.equal(answers.length, 0);
    keydown('2');
    await flush();
    assert.deepEqual(answers[0], { id: 'meaning-1', index: 0, choice: 1 });
    assert.equal(get('transcript').textContent, sentence);
    assert.ok(get(1).classList.contains('correct'));
    assert.equal(get('status').textContent, messages.listeningCorrect[i].replace('{word}', 'harbor').replace('{meaning}', 'sheltered port'));
    assert.equal(get('total').textContent, messages.listeningTotal[i].replace('{correct}', 3).replace('{total}', 6));
    assert.equal(get('queue').hidden, true);
    await get('missing').click();
    assert.deepEqual(modes, ['meaning', 'missing']);
    assert.equal(get('missing').getAttribute('aria-pressed'), 'true');
    assert.equal(get('transcript').textContent, '');
    assert.equal(get('gap').textContent, '');
    await get('play').click();
    sent[1].onend();
    await flush();
    assert.equal(get('transcript').textContent, '');
    assert.equal(get('gap').textContent, gap);
    assert.equal(get(1).lastElementChild.textContent, 'harbor');
    await get(2).click();
    assert.deepEqual(answers[1], { id: 'missing-1', index: 0, choice: 2 });
    assert.ok(get(2).classList.contains('missed'));
    assert.ok(get(1).classList.contains('correct'));
    assert.equal(get('status').textContent, messages.listeningWrong[i].replace('{word}', 'harbor').replace('{meaning}', 'sheltered port'));
    assert.equal(get('score').textContent, messages.collocationScore[i].replace('{correct}', 0).replace('{total}', 1));
    assert.equal(document.activeElement, get('score'));
    assert.equal(get('queue').hidden, false);
    await get('queue').click();
    assert.equal(id('view-listening').hidden, true);
    assert.equal(get('transcript').textContent, '');
    assert.equal(id('rv-title').textContent, messages.queueTitle[i]);
    await id('queue-start').click();
    await id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'harbor');
  });
}

test('sentence listening changes speed on replay, stops cleanly and ignores delayed speech events', async () => {
  const { id, get, sent, requests, modes, window, document, keydown } = await open();
  await get('slow').click();
  await get('play').click();
  const { onend, onerror } = sent[0];
  assert.equal(sent[0].rate, 0.75);
  await get('play').click();
  assert.equal(get('choices').hidden, true);
  await get('fast').click();
  await get('play').click();
  onerror();
  onend();
  assert.equal(get('channel').textContent, '');
  assert.equal(sent[1].rate, 1.25);
  sent[1].onend();
  await flush();
  assert.equal(get('play').textContent, messages.listeningReplay[0]);
  await get('play').click();
  assert.deepEqual(modes, ['meaning']);
  assert.deepEqual(requests.map(r => r.speed), ['slow', 'fast', 'fast']);
  const late = sent[2].onerror;
  keydown('Escape');
  await flush();
  late();
  assert.equal(window.speechSynthesis.cancels, 2);
  assert.equal(document.activeElement, id('lex-listening'));
  assert.equal(get('transcript').textContent, '');
});

test('sentence listening without audio labels the simulation and conceals the full sentence before answering', async () => {
  const { get, answers, keydown, document, modes } = await open({ audio: false, ui_lang: 'zh-TW' });
  await get('missing').click();
  assert.equal(get('channel').textContent, messages.listeningSimulation[2]);
  assert.equal(get('play').textContent, messages.listeningRead[2]);
  assert.ok(get('fast').disabled);
  await get('play').click();
  assert.equal(get('transcript').textContent, sentence);
  assert.equal(document.activeElement, get('ready'));
  assert.equal(get('choices').hidden, true);
  assert.equal(get(1).textContent, '');
  keydown('2');
  assert.equal(answers.length, 0);
  await get('ready').click();
  assert.equal(get('transcript').textContent, '');
  assert.equal(get('gap').textContent, gap);
  assert.equal(get('choices').hidden, false);
  await get(1).click();
  assert.equal(get('channel').textContent, messages.listeningSimulation[2]);
  assert.equal(get('transcript').textContent, sentence);
  await get('next').click();
  assert.deepEqual(modes, ['meaning', 'missing', 'missing']);
  assert.equal(get('choices').hidden, true);
});

test('sentence listening falls back on native errors, a silent engine or an explicit text request', async () => {
  let stalled;
  const { get, sent, window } = await open({ browser: {
    setTimeout(fn, ms) { if (ms === 10000 + sentence.length * 200) stalled = fn; return 1; },
  } });
  for (const reason of ['error', 'timeout', 'manual', 'throw']) {
    if (reason === 'throw') window.speechSynthesis.speak = () => { throw new Error('no voice'); };
    await get('play').click();
    if (reason === 'error') sent.at(-1).onerror();
    if (reason === 'timeout') stalled();
    if (reason === 'manual') await get('text').click();
    assert.equal(get('channel').textContent, messages.listeningSimulation[0], reason);
    assert.equal(get('transcript').textContent, sentence);
    assert.ok(get('choices').hidden);
    await get('ready').click();
    assert.equal(get('transcript').textContent, '');
    await get('refresh').click();
  }
});

test('sentence listening carries misses across questions but requires a fresh playback', async () => {
  const second = { cue: 'lantern', choices: ['portable light', 'sheltered port', 'warm cover'] };
  const data = round();
  data.questions.push(second);
  const { get, sent, keydown } = await open({ overrides: {
    listening_round: () => data,
    listening_playback: ({ index }) => ({ text: index ? 'We lit a lantern.' : sentence, rate: 1 }),
    answer_listening: args => args.index === 0 ? receipt(args) : {
      ...args, word: 'lantern', expected: 0, correct: true, meaning: 'portable light', score: { correct: 3, total: 7 },
    },
  } });
  await get('play').click();
  sent[0].onend();
  await flush();
  await get(0).click();
  assert.equal(get('score').hidden, true);
  await get('next').click();
  keydown('1');
  assert.equal(get('transcript').textContent, '');
  assert.ok(get('choices').hidden);
  assert.equal(get('queue').hidden, false);
  await get('play').click();
  assert.equal(sent[1].text, 'We lit a lantern.');
  sent[1].onend();
  await flush();
  await get(0).click();
  assert.equal(get('score').textContent, 'Round complete · 1/2 correct');
  assert.equal(get('queue').hidden, false);
});

test('sentence listening keeps the original choice through a failed write or lost receipt', async () => {
  let reject;
  const attempts = [];
  const { get, modes, keydown } = await open({ audio: false, overrides: {
    answer_listening: args => {
      attempts.push(structuredClone(args));
      if (attempts.length === 1) return new Promise((_, fail) => { reject = fail; });
      if (attempts.length === 2) return { ...receipt(args), meaning: 'wrong receipt' };
      return receipt(args);
    },
  } });
  await get('play').click();
  await get('ready').click();
  const saving = get(1).click();
  keydown('Escape');
  keydown('1');
  reject('listeningSaveFailed');
  await saving;
  assert.equal(get('status').textContent, messages.listeningSaveFailed[0]);
  await get('missing').click();
  await get('refresh').click();
  assert.deepEqual(modes, ['meaning']);
  await get('retry').click();
  assert.equal(get('status').textContent, messages.listeningInterrupted[0]);
  await get('retry').click();
  assert.deepEqual(attempts, Array(3).fill({ id: 'meaning-1', index: 0, choice: 1 }));
  assert.equal(get('transcript').textContent, sentence);
});

test('sentence listening rejects invalid rounds, stale clips and delayed playback after exit', async () => {
  let data = { ...round(), questions: [] }, loads = 0, resolve;
  const { id, get, sent, document, answers } = await open({ overrides: {
    listening_round: () => data,
    listening_playback: () => {
      if (++loads === 1) throw 'listeningChanged';
      return new Promise(done => { resolve = done; });
    },
  } });
  assert.equal(get('status').textContent, messages.listeningEmpty[0]);
  data = round();
  data.questions[0].choices[2] = data.questions[0].choices[0];
  await get('refresh').click();
  assert.equal(get('status').textContent, messages.listeningLoadFailed[0]);
  data = round();
  await get('refresh').click();
  await get('play').click();
  assert.equal(get('status').textContent, messages.listeningChanged[0]);
  assert.equal(document.activeElement, get('refresh'));
  await get('refresh').click();
  const playing = get('play').click();
  await get('back').click();
  resolve({ text: sentence, rate: 1 });
  await playing;
  assert.equal(document.activeElement, id('lex-listening'));
  assert.equal(answers.length + sent.length, 0);
  assert.equal(get('transcript').textContent, '');
});
