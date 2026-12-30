// Exercise the production queue and result button with synthetic text and voices.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { readFileSync } = require('node:fs');
const { start } = require('../tests/ui-harness.js');

const [dir, revision, loadOrder] = process.argv.slice(2);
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
// Every two adjacent clauses exceed 220 units. Their separators sit well before the cut.
const clauses = Array.from({ length: 36 }, (_, i) =>
  ['湖'.repeat(112 + 17 * (i % 6)) + '，；：、,;'[i % 6], 'zh-CN']);
// A space at 215 fits in the tail window. The next word crosses the limit.
const prose = Array.from({ length: 36 }, (_, i) =>
  [((i % 2 ? 'Bright' : 'Golden') + ' clouds drift over the distant hills ').repeat(5).trim(), 'en-US']);
// The space after the long word falls at 221 and must not hide the one after Ref.
const labels = Array(32).fill([['Ref', 'en-US'], ['x'.repeat(216), 'en-US']]).flat();
const queueCases = [
  ['Short / 短句 / 短句', 'Hello!', [['Hello!', 'en-US']]],
  ['Mixed / 混合 / 混合', mixed.map(([s]) => s).join(' ').concat('\n').repeat(16).trim(), Array(16).fill(mixed).flat()],
  ['Quotes / 引号 / 引號', quotes.map(([s]) => s).join(' ').concat(' ').repeat(16).trim(), Array(16).fill(quotes).flat()],
  ['CJK / 长文 / 長文', '湖'.repeat(8000), cjk, { coldGuesses: 2 }],
  ['Varied CJK / 尾字变化 / 尾字變化', varied.map(([s]) => s).join(''), varied],
  ['Mixed CJK / 中日韩长文 / 中日韓長文', mixedCJK.map(([s]) => s).join(''), mixedCJK],
  ['Clauses / 分句 / 分句', clauses.map(([s]) => s).join(''), clauses],
  ['Prose / 英文段落 / 英文段落', prose.map(([s]) => s).join(' '), prose],
  ['Long words / 长词 / 長詞', labels.map(([s]) => s).join(' ') + ' ', labels],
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

async function sample(text, expected, cold, runner, coldGuesses) {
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
    else if (runner.scripts && revision !== '--self') {
      assert.ok(runner.guesses === expected.length || runner.guesses === coldGuesses);
    } else assert.equal(runner.guesses, coldGuesses);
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

async function runGroup(cases, runners) {
  const results = cases.map(() => runners.map(() => ({ cold: [], replay: [] })));
  const order = runners.map((_, index) => index);
  const reverse = [...order].reverse();
  // Rotate cases in two-pair blocks so a phase of VM warmup can't dominate one case.
  // Each block starts cold, keeping both replays on the same cached text.
  for (let block = 0; block < warmup + pairs; block += 2) {
    for (const [k, [, text, expected, { coldGuesses = expected.length } = {}]] of cases.entries()) {
      const end = Math.min(block + 2, warmup + pairs);
      for (let i = block; i < end; i++) {
        for (const index of (block & 2 ? reverse : order)) {
          const { cold, replay } = results[k][index];
          for (const miss of (i % 2 ? [false, true] : [true, false])) {
            const times = await sample(text, expected, miss, runners[index], coldGuesses);
            if (i >= warmup) (miss ? cold : replay).push(times);
          }
        }
      }
    }
  }
  for (const [k, [name, , expected, { targetLang } = {}]] of cases.entries()) {
    for (const [index, { cold, replay }] of results[k].entries()) {
      assert.equal(cold.length, pairs);
      assert.equal(replay.length, pairs);
      const pair = field => stats(cold, field) + ' → ' + stats(replay, field);
      const label = dir ? (index ? 'B ' : 'A ') : '';
      const guesses = targetLang ? '' : ' guess/判断/判斷 ' + cold[0].guesses + ' → ' + replay[0].guesses;
      console.log(label + name, '(' + expected.length + ')', 'first/首段', pair('first'), 'total/全程', pair('total') + guesses);
    }
  }
}

async function run() {
  const ja = Array(16).fill([
    ['東京駅。', 'ja-JP'], ['2026!', 'ja-JP'], ['Next train.', 'en-US'], ['안녕!', 'ko-KR'],
  ]).flat();
  const buttonCases = [
    ['Result JA / 日语译文 / 日語譯文', ja.map(([s]) => s).join(' '), ja, { targetLang: 'ja' }],
    ['Result TW / 繁中译文 / 繁中譯文', '湖'.repeat(8000),
      cjk.map(([s]) => [s, 'zh-TW']), { targetLang: 'zh-TW' }],
  ];
  console.log('TTS · mock / 模拟 / 模擬 ·', warmup, '+', pairs, 'pairs · µs p50/p95 · cold → replay / 首读 → 重播 / 首讀 → 重播');
  const sources = dir ? [dir, undefined] : [undefined];
  if (loadOrder === 'reverse') sources.reverse();
  const runners = sources.map(version);
  const worktree = 'worktree / 工作区 / 工作區';
  if (dir) {
    const [a, b] = sources.map(base => base && revision !== '--self' ? revision : worktree);
    console.log('A', a, '· B', b);
  }
  await runGroup(queueCases, runners);
  // Keep the original rotation intact. Dot leaders before page numbers are not sentence ends.
  const contents = Array.from({ length: 16 }, (_, i) =>
    ['Chapter ' + (i + 1) + '.'.repeat(96) + (i + 1) * 3, 'en-US']);
  await runGroup([['Dot leaders / 目录点线 / 目錄點線', contents.map(([s]) => s).join('\n'), contents]], runners);
  // Exercise both sides of a line break. Only the CRLF lines end in punctuation.
  const lines = Array(16).fill(mixed).flat();
  const bullets = lines.map(([s, lang]) => ['🔹 ' + s.slice(0, -1), lang]);
  await runGroup([
    ['CRLF / 分行短句 / 分行短句', lines.map(([s]) => s).join('\r\n'), lines],
    ['LF list / 图标列表 / 圖示清單', bullets.map(([s]) => s).join('\n'), bullets],
  ], runners);
  // Many earlier separators, none in units 213–220. Vary the ending to keep language checks independent.
  const technical = Array.from({ length: 36 }, (_, i) => [
    'Internationalization helps readers use the same tools in their own language, from the way a date is ' +
    'shown to the order of entries in a list, the names of the weekdays and the direction of text on the ' +
    (i % 2 ? 'page' : 'screen'), 'en-US',
  ]);
  const landmarks = Array.from({ length: 36 }, (_, i) => [
    '沿着湖畔的旧石板路向北走到木桥边，' + '山坡上的茶园、岸边的垂柳、渔船和渡口、白色的灯塔、远处的雪山、开满花的小路、'.repeat(5) +
    (i % 2 ? '石桥；' : '风车，'), 'zh-CN',
  ]);
  await runGroup([
    ['Technical English / 英文长句 / 英文長句', technical.map(([s]) => s).join(' '), technical],
    ['Chinese lists / 中文列举 / 中文列舉', landmarks.map(([s]) => s).join(''), landmarks],
  ], runners);
  // Isolate whitespace after punctuation from fullwidth labels without spaces.
  const spaces = ['\t', '\u00a0', '\u202f', '\u3000'];
  const spaced = lines.map(([s], i) => (i ? spaces[(i - 1) % spaces.length] : '') + s).join('');
  const schedule = Array(16).fill([
    ['０６時に出発します。', 'ja-JP'], ['０７時に到着します。', 'ja-JP'],
    ['Ａ区开放。', 'zh-CN'], ['Ｂ区关闭。', 'zh-CN'],
  ]).flat();
  await runGroup([
    ['Spaced text / 排版空白 / 排版空白', spaced, lines],
    ['Fullwidth labels / 全角标号 / 全形標號', schedule.map(([s]) => s).join(''), schedule],
  ], runners);
  // Icons follow sentence ends. Flags follow the last comma in a full window.
  const icons = Array(16).fill([
    ['🌤️晴れです。', 'ja-JP'], ['👩🏽‍🚀准备出发！', 'zh-CN'],
    ['🚉도착。', 'ko-KR'], ['☕休息。', 'zh-CN'],
  ]).flat();
  const routes = Array.from({ length: 36 }, (_, i) => i % 2
    ? ['🇰🇷' + '서울에서부산까지'.repeat(16) + '，', 'ko-KR']
    : ['🇯🇵' + '東京から大阪まで'.repeat(16) + '，', 'ja-JP']);
  await runGroup([
    ['Inline icons / 行内图标 / 行內圖示', icons.map(([s]) => s).join(''), icons],
    ['Route flags / 路线旗帜 / 路線旗幟', routes.map(([s]) => s).join(''), routes],
  ], runners);
  // Halfwidth labels follow sentence ends. Voicing marks stay inside words.
  const notices = Array(16).fill([
    ['ﾎｰﾑは二階です。', 'ja-JP'], ['ﾊﾞｽは東口から出ます。', 'ja-JP'],
    ['｢特急｣は通過します。', 'ja-JP'], ['ﾛｯｶｰは改札の外です。', 'ja-JP'],
  ]).flat();
  await runGroup([['Halfwidth kana / 半角片假名 / 半形片假名', notices.map(([s]) => s).join(''), notices]], runners);
  // Each full stop is immediately followed by the next circled step number.
  const walk = [
    '①从南门入园。', '②沿湖向东走。', '③在石桥前左转。', '④穿过竹林。', '⑤沿台阶上山。',
    '⑥在亭子休息。', '⑦往北看瀑布。', '⑧沿原路下山。', '⑨过桥后右转。', '⑩沿溪流前行。',
    '⑪走到小码头。', '⑫乘船去湖心岛。', '⑬下船后向西走。', '⑭参观花园。', '⑮从北门出来。',
    '⑯沿长廊向东走。', '⑰在塔下集合。', '⑱回到码头。', '⑲乘船返回。', '⑳从南门离园。',
  ].map(s => [s, 'zh-CN']);
  await runGroup([['Circled steps / 带圈序号 / 帶圈序號', walk.map(([s]) => s).join(''), walk]], runners);
  // The space at 217 starts a new word. The space after "где" is lookahead only.
  // Keep the detector's existing fallback for text outside the supported scripts.
  const trail = Array.from({ length: 24 }, (_, i) => [
    ['По дороге к озеру мы прошли через старый парк, остановились у деревянного моста, ' +
      'посмотрели на лодки у берега и решили вернуться в город по другой тропе, ' +
      'которая шла вдоль реки через сосновый лес и небольшую деревню,', 'en-US'],
    [i % 2 ? 'где мы часто бывали летом.' : 'жители которой показали нам дорогу.', 'en-US'],
  ]).flat();
  await runGroup([['Russian prose / 俄文长句 / 俄文長句', trail.map(([s]) => s).join(' '), trail]], runners);
  // Each result card has its own VM and queue.
  for (const item of buttonCases) {
    const [, text, , { targetLang }] = item;
    for (const runner of runners) runner.card = await resultCard(text, targetLang, runner);
    await runGroup([item], runners);
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
