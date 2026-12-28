// Exercise the production queue and result button with synthetic text and voices.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { readFileSync } = require('node:fs');
const { start } = require('../tests/ui-harness.js');

const [dir, revision] = process.argv.slice(2);
const warmup = 10, pairs = 101;
const mixed = [
  ['A quiet morning by the lake.', 'en-US'], ['湖面很平静。', 'zh-CN'],
  ['今日は晴れです。', 'ja-JP'], ['좋은 아침입니다!', 'ko-KR'],
];
const quotes = [
  ['「東京駅。」', 'zh-CN'], ['“Ready?”', 'en-US'], ['『はい！』', 'ja-JP'], ['（출발！）', 'ko-KR'],
];
const cjk = [...Array(36).fill(['湖'.repeat(220), 'zh-CN']), ['湖'.repeat(80), 'zh-CN']];
// Same lengths, but even the last code unit must match to reuse detection.
const varied = cjk.map(([s, lang], i) => [s.slice(0, -1) + String.fromCharCode(0x4e00 + i), lang]);
// A late Hangul syllable overrides Han. Kana wins even after Hangul.
const mixedCJK = varied.map(([s, lang], i) => {
  if (i % 3 === 0) return [s, lang];
  const kana = i % 3 === 2;
  return [s.slice(0, -2) + (kana ? '한あ' : '한字'), kana ? 'ja-JP' : 'ko-KR'];
});
const cases = [
  ['Short / 短句 / 短句', 'Hello!', [['Hello!', 'en-US']]],
  ['Mixed / 混合 / 混合', mixed.map(([s]) => s).join(' ').concat('\n').repeat(16).trim(), Array(16).fill(mixed).flat()],
  ['Quotes / 引号 / 引號', quotes.map(([s]) => s).join(' ').concat(' ').repeat(16).trim(), Array(16).fill(quotes).flat()],
  ['CJK / 长文 / 長文', '湖'.repeat(8000), cjk, { coldGuesses: 2 }],
  ['Varied CJK / 尾字变化 / 尾字變化', varied.map(([s]) => s).join(''), varied],
  ['Mixed CJK / 中日韩长文 / 中日韓長文', mixedCJK.map(([s]) => s).join(''), mixedCJK],
];

function version(base) {
  const lib = base || '../ui/lib';
  const { createQueue } = require(lib + '/speech.js');
  const { guessSpeechLang } = require(lib + '/helpers.js');
  const scripts = base && {
    'lib/helpers.js': readFileSync(base + '/helpers.js', 'utf8'),
    'lib/speech.js': readFileSync(base + '/speech.js', 'utf8'),
    'main.js': readFileSync(base + '/main.js', 'utf8'),
  };
  const sent = [];
  const host = {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: { speak(u) { sent.push(u); }, cancel() {} },
  };
  const runner = { scripts, sent, host, guesses: 0 };
  runner.queue = createQueue({
    host,
    guessLanguage(text) { runner.guesses++; return guessSpeechLang(text); },
    onChange() {},
    onError() { assert.fail('TTS / 朗读失败 / 朗讀失敗'); },
  });
  return runner;
}

async function resultCard(text, targetLang, { scripts, host }) {
  const page = await start('index', {}, {}, undefined, scripts);
  const button = page.id('btn-speak-translation');
  Object.assign(page.window, host);
  const emit = (kind, data) => page.emit('glance', { kind, id: 1, ...data });
  emit('source', { text: 'Sample', mode: 'translate' });
  emit('delta', { text: text.slice(0, 20) });
  emit('delta', { text: text.slice(20) });
  assert.equal(button.disabled, true);
  emit('done', { targetLang, ms: 1 });
  page.renderFrame();
  assert.equal(button.disabled, false);
  return { clear: () => page.window.dispatchEvent({ type: 'pagehide' }), button };
}

async function sample(text, expected, cold, runner) {
  const { queue, sent, card } = runner;
  if (cold) (card || queue).clear();
  sent.length = 0;
  runner.guesses = 0;
  const start = performance.now();
  if (card) card.button.click();
  else queue.start(text);
  const first = performance.now();
  for (let i = 0; i < expected.length; i++) {
    sent[i].onend();
    await Promise.resolve();
  }
  const end = performance.now();
  assert.equal(card ? card.button.classList.contains('on') : queue.speaking, false);
  assert.equal(sent.length, expected.length);
  if (!card) {
    // A compatible baseline may predate reuse and classify every segment.
    if (!cold) assert.equal(runner.guesses, 0);
    else if (runner.scripts) assert.ok(runner.guesses === expected.length || runner.guesses === runner.coldGuesses);
    else assert.equal(runner.guesses, runner.coldGuesses);
  }
  for (const [i, [chunk, lang]] of expected.entries()) {
    assert.equal(sent[i].text, chunk);
    assert.equal(sent[i].lang, lang);
    assert.equal(sent[i].onend, null);
    assert.equal(sent[i].onerror, null);
  }
  return { first: (first - start) * 1000, total: (end - start) * 1000, guesses: runner.guesses };
}

function stats(samples, field) {
  const sorted = samples.map(s => s[field]).sort((a, b) => a - b);
  return [0.50, 0.95].map(p => sorted[Math.ceil(sorted.length * p) - 1].toFixed(2)).join('/');
}

async function run() {
  const ja = Array(16).fill([
    ['東京駅。', 'ja-JP'], ['2026!', 'ja-JP'], ['Next train.', 'en-US'], ['안녕!', 'ko-KR'],
  ]).flat();
  cases.push(
    ['Result JA / 日语译文 / 日語譯文', ja.map(([s]) => s).join(' '), ja, { targetLang: 'ja' }],
    ['Result TW / 繁中译文 / 繁中譯文', '湖'.repeat(8000),
      cjk.map(([s]) => [s, 'zh-TW']), { targetLang: 'zh-TW' }],
  );
  console.log('TTS · mock / 模拟 / 模擬 ·', warmup, '+', pairs, 'pairs · µs p50/p95 · cold → replay / 首读 → 重播 / 首讀 → 重播');
  const runners = dir ? [version(dir), version()] : [version()];
  if (dir) console.log('A', revision, '· B worktree / 工作区 / 工作區');
  for (const [name, text, expected, { targetLang, coldGuesses = expected.length } = {}] of cases) {
    for (const runner of runners) {
      runner.card = targetLang && await resultCard(text, targetLang, runner);
      runner.coldGuesses = coldGuesses;
      runner.cold = [];
      runner.replay = [];
    }
    const reverse = [...runners].reverse();
    for (let i = 0; i < warmup + pairs; i++) {
      // Balance version order independently of cold/replay order.
      for (const runner of (i & 2 ? reverse : runners)) {
        for (const miss of (i % 2 ? [false, true] : [true, false])) {
          const times = await sample(text, expected, miss, runner);
          if (i >= warmup) (miss ? runner.cold : runner.replay).push(times);
        }
      }
    }
    for (const [index, { cold, replay }] of runners.entries()) {
      const pair = field => stats(cold, field) + ' → ' + stats(replay, field);
      const label = dir ? (index ? 'B ' : 'A ') : '';
      const guesses = targetLang ? '' : ' guess/判断/判斷 ' + cold[0].guesses + ' → ' + replay[0].guesses;
      console.log(label + name, '(' + expected.length + ')', 'first/首段', pair('first'), 'total/全程', pair('total') + guesses);
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
