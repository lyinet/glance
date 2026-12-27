// Exercise the production queue without a system voice, IPC, DOM or user data.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { guessSpeechLang } = require('../ui/lib/helpers.js');
const { createQueue } = require('../ui/lib/speech.js');

const mixed = [
  ['A quiet morning by the lake.', 'en-US'], ['湖面很平静。', 'zh-CN'],
  ['今日は晴れです。', 'ja-JP'], ['좋은 아침입니다!', 'ko-KR'],
];
const cases = [
  ['Short / 短句 / 短句', 'Hello!', [['Hello!', 'en-US']]],
  ['Mixed / 混合 / 混合', mixed.map(([s]) => s).join(' ').concat('\n').repeat(16).trim(), Array(16).fill(mixed).flat()],
  ['CJK / 长文 / 長文', '湖'.repeat(8000), [...Array(36).fill(['湖'.repeat(220), 'zh-CN']), ['湖'.repeat(80), 'zh-CN']]],
];

const sent = [];
let guesses = 0;
const queue = createQueue({
  host: {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: { speak(u) { sent.push(u); }, cancel() {} },
  },
  guessLanguage(text) { guesses++; return guessSpeechLang(text); },
  onChange() {},
  onError() { assert.fail('TTS / 朗读失败 / 朗讀失敗'); },
});

async function sample(text, expected, cold) {
  if (cold) queue.clear();
  sent.length = 0;
  guesses = 0;
  const start = performance.now();
  queue.start(text);
  const first = performance.now();
  for (let i = 0; i < expected.length; i++) {
    sent[i].onend();
    await Promise.resolve();
  }
  const end = performance.now();
  assert.equal(queue.speaking, false);
  assert.equal(sent.length, expected.length);
  assert.equal(guesses, cold ? expected.length : 0);
  for (const [i, [chunk, lang]] of expected.entries()) {
    assert.equal(sent[i].text, chunk);
    assert.equal(sent[i].lang, lang);
  }
  return { first: (first - start) * 1000, total: (end - start) * 1000 };
}

function stats(samples, field) {
  const sorted = samples.map(s => s[field]).sort((a, b) => a - b);
  return [0.50, 0.95].map(p => sorted[Math.ceil(sorted.length * p) - 1].toFixed(2)).join('/');
}

async function run() {
  console.log('TTS · mock / 模拟 / 模擬 · 10 + 101 pairs · µs p50/p95 · cold → replay / 首读 → 重播 / 首讀 → 重播');
  for (const [name, text, expected] of cases) {
    const cold = [], replay = [];
    for (let i = 0; i < 111; i++) {
      for (const miss of (i % 2 ? [false, true] : [true, false])) {
        const times = await sample(text, expected, miss);
        if (i >= 10) (miss ? cold : replay).push(times);
      }
    }
    const pair = field => stats(cold, field) + ' → ' + stats(replay, field);
    console.log(name, '(' + expected.length + ')', 'first/首段', pair('first'), 'total/全程', pair('total'));
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
