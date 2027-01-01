// Glance 前端单测 + CSP/HTML 静态检查：node --test，零依赖。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const UI = path.join(ROOT, 'ui');
const H = require('../ui/lib/helpers.js');
const i18n = require('../ui/lib/i18n.js');

// Keep the original Simplified Chinese expectations scoped to these tests.
function inChinese(t) {
  const before = i18n.locale;
  i18n.apply('zh-CN');
  t.after(() => i18n.apply(before));
}

// ---------- 纯函数 ----------
test('clamp 收敛范围', () => {
  assert.equal(H.clamp(5, 0, 2), 2);
  assert.equal(H.clamp(-5, 0, 2), 0);
  assert.equal(H.clamp(1, 0, 2), 1);
});

test('parseNumber 解析失败回退', () => {
  assert.equal(H.parseNumber('1.5', 0), 1.5);
  assert.equal(H.parseNumber('abc', 9), 9);
  assert.equal(H.parseNumber('', 9), 9);
  assert.equal(H.parseNumber(null, 9), 9);
});

test('parseTemperature 边界', () => {
  assert.equal(H.parseTemperature(''), 0.2);          // 空串 → 默认
  assert.equal(H.parseTemperature('abc'), 0.2);       // 非法 → 默认
  assert.equal(H.parseTemperature(undefined), 0.2);   // 缺失 → 默认
  assert.equal(H.parseTemperature('0'), 0);           // 显式 0 生效
  assert.equal(H.parseTemperature('-1'), 0);          // 低于下限收敛
  assert.equal(H.parseTemperature('3'), 2);           // 高于上限收敛
  assert.equal(H.parseTemperature('0.7'), 0.7);
  assert.equal(H.parseTemperature('1.5', 0.5), 1.5);
});

test('escapeHtml 转义 XSS 字符', () => {
  assert.equal(H.escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(H.escapeHtml('a"b\'c&d'), 'a&quot;b&#39;c&amp;d');
  assert.equal(H.escapeHtml('<img onerror=x>'), '&lt;img onerror=x&gt;');
  assert.equal(H.escapeHtml('plain'), 'plain');
  assert.equal(H.escapeHtml(5), '5');
});

test('joinStatus 丢空段并用 · 连接', () => {
  assert.equal(H.joinStatus('识别 30 ms', null, '翻译 120 ms'), '识别 30 ms · 翻译 120 ms');
  assert.equal(H.joinStatus(null, '', undefined), '');
  assert.equal(H.joinStatus('a'), 'a');
});

test('wordTokens 切词：标点、连字符、撇号', () => {
  const t = H.wordTokens('hello, world');
  assert.deepEqual(t, [
    { text: 'hello', word: true, start: 0 },
    { text: ', ', word: false, start: 5 },
    { text: 'world', word: true, start: 7 },
  ]);
  // 撇号与连字符留在词内
  const c = H.wordTokens("don't well-known it’s");
  assert.deepEqual(c.filter((x) => x.word).map((x) => x.text), ["don't", 'well-known', 'it’s']);
  // 数字断开词边界
  const n = H.wordTokens('abc123 def');
  assert.deepEqual(n.map((x) => x.text), ['abc', '123 ', 'def']);
  assert.deepEqual(H.wordTokens(''), []);
});

test('lemmas 词形还原', () => {
  assert.ok(H.lemmas('cats').includes('cat'));
  assert.ok(H.lemmas('running').includes('run'));   // 双写辅音
  assert.ok(H.lemmas('studies').includes('study')); // ies → y
  assert.ok(H.lemmas('played').includes('play'));   // ed → 去尾
  assert.ok(H.lemmas('studied').includes('study')); // ied → y
  assert.ok(H.lemmas('quickly').includes('quick'));
  assert.ok(H.lemmas('cat').includes('cat'));
  assert.ok(!H.lemmas('ab').includes('a'));         // 太短不削
});

test('lemmas preserve overlapping suffixes, candidate order and minimum stem length', () => {
  for (const [word, ...derived] of [
    ['bus'], ['cats', 'cat'], ['boxes', 'boxe', 'box'], ['studies', 'studie', 'studi', 'study'],
    ['tied', 'tie'], ['studied', 'studi', 'studie', 'study', 'studie'],
    ['stopped', 'stopp', 'stoppe', 'stoppe', 'stop'], ['running', 'runn', 'runne', 'run'],
    ['bring'], ['quickly', 'quick'], ['faster', 'fast'], ['fastest', 'fast'], ['slow'], [''],
  ]) assert.deepEqual(H.lemmas(word), [word, ...derived]);
});

test('isKnownWord 查遇见本', () => {
  const known = new Set(['run', 'cat']);
  assert.ok(H.isKnownWord('Running', known));
  assert.ok(H.isKnownWord('Cats', known));
  assert.ok(!H.isKnownWord('Dog', known));
});

test('sentenceAt 定位所在句', () => {
  const text = 'First sentence here. Second one! Third? Last part';
  assert.equal(H.sentenceAt(text, 3), 'First sentence here.');
  assert.equal(H.sentenceAt(text, 25), 'Second one!');
  assert.equal(H.sentenceAt(text, text.indexOf('part')), 'Last part');
  assert.equal(H.sentenceAt('only one', 0), 'only one');
});

test('sentenceAt 保留紧邻词首的整串句末标点和换行边界', () => {
  const prefix = 'Earlier. '.repeat(30);
  const text = prefix + 'Wait?!...Next word.\n🌱 尾句。Last?!';
  const next = text.indexOf('Next');
  // 原匹配包含右端点。紧贴句末的下一个词首仍命中前一句。
  assert.equal(H.sentenceAt(text, next), 'Wait?!...');
  assert.equal(H.sentenceAt(text, next + 1), 'Next word.');
  assert.equal(H.sentenceAt(text, text.indexOf('\n')), 'Next word.');
  assert.equal(H.sentenceAt(text, text.indexOf('Last')), '🌱 尾句。Last?!');
  assert.equal(H.sentenceAt(text, text.length), '🌱 尾句。Last?!');
  const long = '🌱 ' + '字'.repeat(180) + ' river?!';
  assert.equal(H.sentenceAt(prefix + long, prefix.length + long.indexOf('river')), long);
});

test('sentenceAt 与从头匹配在回看窗口两端、连续标点及无匹配时一致', () => {
  for (const text of [
    'x'.repeat(125) + '?!...Next.\n\n End',
    '🌱 One! '.repeat(20) + '中。文\r\n\n...?!  Last?\n',
    '  First' + '!?'.repeat(90) + 'Word. ' + '尾'.repeat(130),
    '\n?!'.repeat(55) + '\n',
  ]) {
    const matches = [...text.matchAll(/[^.!?\n]+[.!?]*/g)];
    const check = offset => {
      const hit = matches.find(m => offset >= m.index && offset <= m.index + m[0].length);
      assert.equal(H.sentenceAt(text, offset), (hit ? hit[0] : text).trim(), 'offset ' + offset);
    };
    for (let offset = -1; offset <= text.length + 1; offset++) check(offset);
    for (const offset of [128.5, NaN, Infinity, undefined]) check(offset);
  }
});

test('cloze #1 prefers an exact word anywhere over prefixes, embedded text and inflections', () => {
  assert.deepEqual(H.cloze('A caterpillar met a CAT.', 'cat'), ['A caterpillar met a ', 'CAT', '.']);
  assert.deepEqual(H.cloze('Cats scatter. A cat!', 'CAT'), ['Cats scatter. A ', 'cat', '!']);
  assert.deepEqual(H.cloze('Running? I RUN.', 'run'), ['Running? I ', 'RUN', '.']);
  assert.deepEqual(H.cloze('🐈 ‘CAT’ and cat.', 'cat'), ['🐈 ‘', 'CAT', '’ and cat.']);
  assert.equal(H.cloze('A caterpillar scatters cat-like cat2 _cat.', 'cat'), null);
  assert.equal(H.wordRangeIn('cat', '  '), null);
});

test('cloze rejects a spurious -er stem on either side and keeps regular inflections', () => {
  assert.deepEqual(H.cloze('We cater for cats.', 'cat'), ['We cater for ', 'cats', '.']);
  assert.equal(H.cloze('We cater.', 'cat'), null);
  assert.equal(H.cloze('Only cats.', 'cater'), null);
  assert.equal(H.cloze('We cater.', 'cats'), null);
  assert.deepEqual(H.cloze('Cater for cats, CAT!', 'cat'), ['Cater for cats, ', 'CAT', '!']);
  for (const [word, form] of [['cat', 'cats'], ['cat', 'Cat’s'], ['study', 'studied'],
    ['run', 'running'], ['hope', 'hoped'], ['fast', 'faster'], ['big', 'bigger']]) {
    assert.deepEqual(H.cloze(form + '.', word), ['', form, '.']);
  }
});

test('cloze keeps whole inflections, contractions and phrases with original offsets', () => {
  assert.deepEqual(H.cloze('A caterpillar saw cats.', 'cat'), ['A caterpillar saw ', 'cats', '.']);
  assert.deepEqual(H.cloze('She studied!', 'study'), ['She ', 'studied', '!']);
  assert.deepEqual(H.cloze('İ · He’s here.', "he's"), ['İ · ', 'He’s', ' here.']);
  assert.deepEqual(H.cloze('Take office. TAKE  OFF!', 'take off'), ['Take office. ', 'TAKE  OFF', '!']);
});

test('wordRangeIn / cloze 挖空不破坏标点', () => {
  assert.deepEqual(H.cloze('I believe, truly, in you.', 'believe'),
    ['I ', 'believe', ', truly, in you.']);
  // 词干匹配带词形变化的词
  assert.deepEqual(H.cloze('He was running fast.', 'run'),
    ['He was ', 'running', ' fast.']);
  assert.equal(H.cloze('No match here.', 'zebra'), null);
  assert.deepEqual(H.wordRangeIn('a cat.', 'cat'), [2, 5]);
});

test('ago 相对时间', (t) => {
  inChinese(t);
  const now = 1_700_000_000;
  assert.equal(H.ago(now - 10, now), '刚刚');
  assert.equal(H.ago(now - 300, now), '5 分钟前');
  assert.equal(H.ago(now - 7200, now), '2 小时前');
  assert.equal(H.ago(now - 3 * 86400, now), '3 天前');
  // 超过 30 天走本地日期格式
  assert.equal(H.ago(0, now), new Date(0).toLocaleDateString('zh-CN'));
});

test('todayStr 输出 YYYY-MM-DD', () => {
  assert.equal(H.todayStr(new Date(2024, 0, 5)), '2024-01-05');
  assert.equal(H.todayStr(new Date(2024, 11, 31)), '2024-12-31');
});

test('isValidEndpoint 接口地址合理性', () => {
  assert.ok(H.isValidEndpoint('https://api.openai.com/v1'));
  assert.ok(H.isValidEndpoint('http://localhost:8080/v1'));
  assert.ok(H.isValidEndpoint('  https://x.com/v1  '));
  assert.ok(!H.isValidEndpoint(''));
  assert.ok(!H.isValidEndpoint('api.openai.com'));       // 缺协议
  assert.ok(!H.isValidEndpoint('ftp://x.com'));          // 非 http(s)
  assert.ok(!H.isValidEndpoint('javascript:alert(1)'));
  assert.ok(!H.isValidEndpoint('https://'));             // 无主机名
});

test('isValidModel 模型名', () => {
  assert.ok(H.isValidModel('gpt-4o-mini'));
  assert.ok(!H.isValidModel(''));
  assert.ok(!H.isValidModel('  '));
  assert.ok(!H.isValidModel('has space'));
});

test('isValidHotkey / normalizeHotkey', () => {
  assert.ok(H.isValidHotkey('CommandOrControl+Shift+1'));
  assert.ok(H.isValidHotkey('Alt+Space'));
  assert.ok(!H.isValidHotkey(''));
  assert.ok(!H.isValidHotkey('Ctrl+'));        // 尾段为空
  assert.ok(!H.isValidHotkey('+Shift'));       // 头段为空
  assert.ok(!H.isValidHotkey('C trl+1'));      // 段内含空格
  // 去重规范化：大小写、修饰键顺序不敏感
  assert.equal(H.normalizeHotkey('Shift+Cmd+1'), H.normalizeHotkey('cmd+shift+1'));
});

test('validateSettings 整表校验', (t) => {
  inChinese(t);
  const ok = { base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini', temperature: '0.2', hotkeys: ['Cmd+Shift+1', 'Cmd+Shift+2', 'Cmd+Shift+3'] };
  assert.equal(H.validateSettings(ok), null);
  // 快捷键留空合法（不注册）
  assert.equal(H.validateSettings({ ...ok, hotkeys: ['', '  ', 'Alt+Space'] }), null);
  // 温度留空合法（保存时回退默认）
  assert.equal(H.validateSettings({ ...ok, temperature: '' }), null);
  assert.match(H.validateSettings({ ...ok, base_url: 'api.x.com' }), /接口地址/);
  assert.match(H.validateSettings({ ...ok, model: '' }), /模型名/);
  assert.match(H.validateSettings({ ...ok, temperature: 'abc' }), /温度/);
  assert.match(H.validateSettings({ ...ok, temperature: '3' }), /温度/);
  assert.match(H.validateSettings({ ...ok, hotkeys: ['Cmd++1'] }), /快捷键/);
  assert.match(H.validateSettings({ ...ok, hotkeys: ['Cmd+1', 'cmd+1'] }), /重复/);
});

test('语言选项清单：OCR 9 项、目标语言 6 项且都含 auto', () => {
  assert.equal(H.OCR_LANGUAGE_CODES.length, 9);
  assert.equal(H.TARGET_LANGUAGE_CODES.length, 6);
  assert.ok(H.OCR_LANGUAGE_CODES.includes('auto'));
  assert.ok(H.TARGET_LANGUAGE_CODES.includes('auto'));
});

test('isValidOcrLanguage / isValidTargetLang', () => {
  for (const c of ['auto', 'en-US', 'ja-JP', 'ko-KR', 'zh-Hans', 'zh-Hant', 'fr-FR', 'de-DE', 'es-ES']) {
    assert.ok(H.isValidOcrLanguage(c), c);
  }
  assert.ok(!H.isValidOcrLanguage('zh-CN'));   // 目标语言代码不是 OCR 代码
  assert.ok(!H.isValidOcrLanguage('xx-XX'));
  assert.ok(!H.isValidOcrLanguage(''));
  for (const c of ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'auto']) {
    assert.ok(H.isValidTargetLang(c), c);
  }
  assert.ok(!H.isValidTargetLang('en-US'));
  assert.ok(!H.isValidTargetLang(''));
});

test('normalizeOcrLanguages 过滤、去重、auto 收敛', () => {
  assert.deepEqual(H.normalizeOcrLanguages(['ja-JP', 'en-US', 'ja-JP']), ['ja-JP', 'en-US']);
  assert.deepEqual(H.normalizeOcrLanguages(['en-US', 'auto']), ['auto']);
  assert.deepEqual(H.normalizeOcrLanguages([]), ['auto']);
  assert.deepEqual(H.normalizeOcrLanguages(['xx', '  ']), ['auto']);
  assert.deepEqual(H.normalizeOcrLanguages('fr-FR'), ['fr-FR']);  // 单个字符串也接受
  assert.deepEqual(H.normalizeOcrLanguages(null), ['auto']);
});

test('normalizeTargetLang 代码透传 + 旧版显示名归一', () => {
  assert.equal(H.normalizeTargetLang('zh-CN'), 'zh-CN');
  assert.equal(H.normalizeTargetLang('zh-TW'), 'zh-TW');
  assert.equal(H.normalizeTargetLang('en'), 'en');
  assert.equal(H.normalizeTargetLang('ja'), 'ja');
  assert.equal(H.normalizeTargetLang('ko'), 'ko');
  assert.equal(H.normalizeTargetLang('auto'), 'auto');
  // 旧版 config.json 里的中文显示名
  assert.equal(H.normalizeTargetLang('简体中文'), 'zh-CN');
  assert.equal(H.normalizeTargetLang('繁體中文'), 'zh-TW');
  assert.equal(H.normalizeTargetLang('日本語'), 'ja');
  assert.equal(H.normalizeTargetLang('English'), 'en');
  assert.equal(H.normalizeTargetLang('中英自动互译'), 'auto');
  // 无法识别回退 zh-CN
  assert.equal(H.normalizeTargetLang(''), 'zh-CN');
  assert.equal(H.normalizeTargetLang('klingon'), 'zh-CN');
});

test('PROFILE_PRESETS 预设齐全且字段合法', () => {
  assert.deepEqual(Object.keys(H.PROFILE_PRESETS).sort(), ['deepseek', 'ollama', 'openai', 'siliconflow']);
  for (const [key, p] of Object.entries(H.PROFILE_PRESETS)) {
    assert.ok(p.name, `${key} 缺 name`);
    assert.ok(H.isValidEndpoint(p.base_url), `${key} base_url 非法: ${p.base_url}`);
    assert.ok(H.isValidModel(p.model), `${key} model 非法: ${p.model}`);
  }
  // Ollama 是本机端点，其余都是远程接口
  assert.ok(H.isLocalEndpoint(H.PROFILE_PRESETS.ollama.base_url));
  for (const key of ['openai', 'deepseek', 'siliconflow']) {
    assert.ok(!H.isLocalEndpoint(H.PROFILE_PRESETS[key].base_url), key);
  }
});

test('isLocalEndpoint 本机端点识别', () => {
  for (const u of [
    'http://localhost:11434/v1',
    'http://127.0.0.1:8080/v1',
    'http://127.15.0.9:1234',
    'http://[::1]:11434/v1',
    'http://my.localhost:3000/v1',
    'localhost:11434/v1',
  ]) {
    assert.ok(H.isLocalEndpoint(u), u);
  }
  for (const u of ['https://api.openai.com/v1', 'https://api.siliconflow.cn/v1', '', 'https://127.evil.com']) {
    assert.ok(!H.isLocalEndpoint(u), u);
  }
});

test('needsApiKey 本机端点可留空', () => {
  assert.ok(!H.needsApiKey('http://localhost:11434/v1'));
  assert.ok(!H.needsApiKey('http://127.0.0.1:8080/v1'));
  assert.ok(H.needsApiKey('https://api.openai.com/v1'));
  assert.ok(H.needsApiKey('https://api.deepseek.com/v1'));
});

test('翻译风格代码与中文名归一', () => {
  for (const s of H.TRANSLATION_STYLES) {
    assert.ok(H.isValidTranslationStyle(s), s);
    assert.equal(H.normalizeTranslationStyle(s), s);
  }
  assert.equal(H.TRANSLATION_STYLES.length, 5);
  assert.equal(H.normalizeTranslationStyle('自然准确'), 'balanced');
  assert.equal(H.normalizeTranslationStyle('精准直译'), 'literal');
  assert.equal(H.normalizeTranslationStyle('地道口语'), 'casual');
  assert.equal(H.normalizeTranslationStyle('学术技术'), 'technical');
  assert.equal(H.normalizeTranslationStyle('简洁字幕'), 'concise');
  // 无法识别回退 balanced
  assert.equal(H.normalizeTranslationStyle(''), 'balanced');
  assert.equal(H.normalizeTranslationStyle('花哨'), 'balanced');
  assert.ok(!H.isValidTranslationStyle('flowery'));
});

test('sanitizeCustomPrompt 剥控制字符并截到 500 字', () => {
  assert.equal(H.sanitizeCustomPrompt('  用武侠腔  '), '用武侠腔');
  assert.equal(H.sanitizeCustomPrompt('a\x07b\x01c'), 'abc');
  assert.equal(H.sanitizeCustomPrompt('a\nb\tc'), 'a\nb\tc');
  assert.equal(H.sanitizeCustomPrompt('汉'.repeat(600)).length, 500);
  assert.equal(H.sanitizeCustomPrompt(''), '');
  assert.equal(H.sanitizeCustomPrompt(null), '');
});

test('newProfileId 生成唯一非空 id', () => {
  const a = H.newProfileId();
  const b = H.newProfileId();
  assert.ok(a && b);
  assert.notEqual(a, b);
  assert.match(a, /^p[a-z0-9]+$/);
});

test('字幕镜偏好收敛（与后端 config.rs 口径一致）', () => {
  // 字号 14–36，非法回退 22
  assert.equal(H.normalizeLensFontSize(99), 36);
  assert.equal(H.normalizeLensFontSize(5), 14);
  assert.equal(H.normalizeLensFontSize('abc'), 22);
  assert.equal(H.normalizeLensFontSize(null), 22);
  assert.equal(H.normalizeLensFontSize(18.6), 19);
  // 采样间隔 300–3000，非法回退 800
  assert.equal(H.normalizeLensInterval(10), 300);
  assert.equal(H.normalizeLensInterval(99999), 3000);
  assert.equal(H.normalizeLensInterval('x'), 800);
  assert.equal(H.normalizeLensInterval(500), 500);
  // 透明度 0.45–1，非法回退 0.9
  assert.equal(H.normalizeLensOpacity(0.01), 0.45);
  assert.equal(H.normalizeLensOpacity(5), 1);
  assert.equal(H.normalizeLensOpacity('x'), 0.9);
  assert.equal(H.normalizeLensOpacity(0.75), 0.75);
});

test('nextLensOpacity 档位循环', () => {
  assert.equal(H.nextLensOpacity(1), 0.9);
  assert.equal(H.nextLensOpacity(0.9), 0.75);
  assert.equal(H.nextLensOpacity(0.75), 0.6);
  assert.equal(H.nextLensOpacity(0.6), 0.45);
  // 最暗档绕回最亮
  assert.equal(H.nextLensOpacity(0.45), 1);
  // 不在档位里的值先归一
  assert.equal(H.nextLensOpacity(0.83), 1);
  assert.equal(H.LENS_OPACITY_STEPS.length, 5);
});

// ---------- 遇见本 v2：筛选 / 排序 / 标签 ----------
test('parseTagsInput 逗号分隔、小写去重、上限', () => {
  assert.deepEqual(H.parseTagsInput('Rust, 编程 ,Rust'), ['rust', '编程']);
  assert.deepEqual(H.parseTagsInput('a，b、c;d；e'), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(H.parseTagsInput(''), []);
  assert.deepEqual(H.parseTagsInput('  , ,, '), []);
  assert.deepEqual(H.parseTagsInput(null), []);
  const many = Array.from({ length: 15 }, (_, i) => `t${i}`).join(',');
  assert.equal(H.parseTagsInput(many).length, 10);
  assert.equal(H.parseTagsInput('x'.repeat(40))[0].length, 24);
});

test('lexiconAllTags 汇总去重并排序', () => {
  const entries = [
    { tags: ['beta', 'alpha'] },
    { tags: ['gamma', 'alpha'] },
    {},
    { tags: [] },
  ];
  assert.deepEqual(H.lexiconAllTags(entries), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(H.lexiconAllTags([]), []);
});

test('lexiconFilterEntries 筛选 + 标签 + 搜索', () => {
  const now = 1000;
  const entries = [
    { word: 'alpha', gloss: '甲', definition: '', note: '', tags: ['geo'], starred: true, archived: false, encounters: 5, last_seen: 900, stage: 0, due: 500 },
    { word: 'beta', gloss: '乙', definition: '', note: 'river note', tags: [], starred: false, archived: true, encounters: 1, last_seen: 800, stage: 0, due: 100 },
    { word: 'gamma', gloss: '丙', definition: '', note: '', tags: ['geo', 'math'], starred: false, archived: false, encounters: 2, last_seen: 700, stage: 0, due: 2000 },
    { word: 'delta', gloss: '丁', definition: '', note: '', tags: [], starred: false, archived: false, encounters: 3, last_seen: 600, stage: 8, due: 100 },
  ];
  const words = (list) => list.map((e) => e.word);
  // 全部 / 星标 / 待回响（stage<8 且 due<=now 且未归档）/ 已归档
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { now })), ['alpha', 'beta', 'gamma', 'delta']);
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { filter: 'starred', now })), ['alpha']);
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { filter: 'due', now })), ['alpha']);
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { filter: 'archived', now })), ['beta']);
  // 标签精确匹配
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { tag: 'geo', now })).sort(), ['alpha', 'gamma']);
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { tag: 'math', now })), ['gamma']);
  // 搜索覆盖 word/gloss/definition/note/tags
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { query: 'river', now })), ['beta']);
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { query: 'math', now })), ['gamma']);
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { query: 'alp', now })), ['alpha']);
  // 组合：筛选 + 搜索
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { filter: 'archived', query: 'river', now })), ['beta']);
  assert.deepEqual(words(H.lexiconFilterEntries(entries, { filter: 'archived', query: 'zzz', now })), []);
});

test('lexiconSortEntries 三种排序且不改原数组', () => {
  const entries = [
    { word: 'alpha', encounters: 5, last_seen: 900 },
    { word: 'beta', encounters: 1, last_seen: 800 },
    { word: 'gamma', encounters: 2, last_seen: 700 },
    { word: 'delta', encounters: 3, last_seen: 600 },
  ];
  const words = (list) => list.map((e) => e.word);
  assert.deepEqual(words(H.lexiconSortEntries(entries, 'recent')), ['alpha', 'beta', 'gamma', 'delta']);
  assert.deepEqual(words(H.lexiconSortEntries(entries, 'frequent')), ['alpha', 'delta', 'gamma', 'beta']);
  assert.deepEqual(words(H.lexiconSortEntries(entries, 'alpha')), ['alpha', 'beta', 'delta', 'gamma']);
  // 原数组顺序不变
  assert.deepEqual(words(entries), ['alpha', 'beta', 'gamma', 'delta']);
});

test('groupLexiconByTag duplicates multi-tag entries, keeps untagged last and sorts each group A–Z', () => {
  const entries = [
    { word: 'zebra', tags: ['animals', 'all'] },
    { word: 'apple', tags: ['all'] },
    { word: 'blank', tags: [] },
    { word: 'multi', tags: ['all', 'animals'] },
  ];
  const groups = H.groupLexiconByTag(entries);
  assert.deepEqual(groups.map(group => group.tag), ['all', 'animals', '']);
  assert.deepEqual(groups.map(group => group.entries.map(entry => entry.word)), [
    ['apple', 'multi', 'zebra'], ['multi', 'zebra'], ['blank'],
  ]);
  assert.deepEqual(entries.map(entry => entry.word), ['zebra', 'apple', 'blank', 'multi']);
});

test('lexiconMarkdown preserves group order and escapes synthetic fields', () => {
  const text = H.lexiconMarkdown([
    { title: 'Tag #all · 2', entries: [{ word: 'first', gloss: 'A *meaning*', definition: '', sightings: [] }, { word: 'second', gloss: 'B', definition: '', sightings: [] }] },
    { title: 'No tags · 1', entries: [{ word: 'last', gloss: 'C', definition: '', sightings: [] }] },
  ]);
  assert.ok(text.startsWith('## Tag \\#all · 2\n\n- **first** — A \\*meaning\\*'));
  assert.ok(text.indexOf('**first**') < text.indexOf('**second**'));
  assert.ok(text.indexOf('**second**') < text.indexOf('## No tags'));
});

// ---------- 回响 v2：SM-2 预览与出题模式 ----------
test('entryIntervalDays 透传与旧 stage 播种', () => {
  assert.equal(H.entryIntervalDays({ interval_days: 7 }), 7);
  // interval_days 缺失 → 按旧 stage 从间隔表播种（stage 3 = INTERVALS[3] = 7）
  assert.equal(H.entryIntervalDays({ interval_days: 0, stage: 3 }), 7);
  assert.equal(H.entryIntervalDays({ stage: 8 }), 120);  // 毕业词播 120
  assert.equal(H.entryIntervalDays({ stage: 0 }), 0);    // 新词不播种
  assert.equal(H.entryIntervalDays({}), 0);
  assert.equal(H.entryIntervalDays(null), 0);
});

test('entryEase 缺失回退 2.5、收敛 1.3..=3.0', () => {
  assert.equal(H.entryEase({}), 2.5);
  assert.equal(H.entryEase({ ease: 0 }), 2.5);
  assert.equal(H.entryEase({ ease: 1.0 }), 1.3);
  assert.equal(H.entryEase({ ease: 9.9 }), 3.0);
  assert.equal(H.entryEase({ ease: 2.35 }), 2.35);
  assert.equal(H.entryEase(null), 2.5);
});

test('previewIntervals 与后端 SM-2 口径一致', () => {
  // 新词：again→1 / hard→1.2 / good→1 / easy→4
  const fresh = H.previewIntervals({ reviews: 0, interval_days: 0, ease: 2.5 });
  assert.equal(fresh.again, 1);
  assert.equal(fresh.hard, 1.2);
  assert.equal(fresh.good, 1);
  assert.equal(fresh.easy, 4);
  // 第二次 good → 3 天
  assert.equal(H.previewIntervals({ reviews: 1, interval_days: 1, ease: 2.5 }).good, 3);
  // 之后 prev*ease（与 prev+1 取大）：10*2.5=25，easy 10*2.5*1.3=32.5，hard 12
  const e = { reviews: 3, interval_days: 10, ease: 2.5 };
  const p = H.previewIntervals(e);
  assert.equal(p.hard, 12);
  assert.equal(p.good, 25);
  assert.ok(Math.abs(p.easy - 32.5) < 1e-4);
  // ease 低时 prev+1 保底：prev=3、ease=1.3 → 3.9 < 4 → 4
  assert.equal(H.previewIntervals({ reviews: 9, interval_days: 3, ease: 1.3 }).good, 4);
  // 间隔封顶 365
  const capped = H.previewIntervals({ reviews: 9, interval_days: 300, ease: 2.5 });
  assert.equal(capped.good, 365);
  assert.equal(capped.easy, 365);
  // 旧词条播种：stage 3、无 interval → prev 7，hard = 7*1.2
  assert.ok(Math.abs(H.previewIntervals({ reviews: 5, stage: 3 }).hard - 8.4) < 1e-4);
});

test('formatIntervalDays 取整与边界', (t) => {
  inChinese(t);
  assert.equal(H.formatIntervalDays(1), '1天');
  assert.equal(H.formatIntervalDays(2.4), '2天');
  assert.equal(H.formatIntervalDays(7.5), '8天');
  assert.equal(H.formatIntervalDays(0.4), '1天');
  assert.equal(H.formatIntervalDays(0), '当天');
  assert.equal(H.formatIntervalDays(-3), '当天');
  assert.equal(H.formatIntervalDays(365), '365天');
  assert.equal(H.formatIntervalDays(999), '365天');
  assert.equal(H.formatIntervalDays('abc'), '当天');
  assert.equal(H.formatIntervalDays(null), '当天');
});

test('echo 出题模式 helpers', (t) => {
  inChinese(t);
  assert.deepEqual(H.ECHO_MODES, ['cloze', 'recall']);
  assert.equal(H.echoModeLabel('cloze'), '原句挖空');
  assert.equal(H.echoModeLabel('recall'), '看释义想词');
  assert.equal(H.echoModeLabel('weird'), '原句挖空');
  assert.equal(H.nextEchoMode('cloze'), 'recall');
  assert.equal(H.nextEchoMode('recall'), 'cloze');
  assert.ok(H.isEchoMode('cloze') && H.isEchoMode('recall'));
  assert.ok(!H.isEchoMode('other'));
});

test('ECHO_GRADES 四档：id、中文标签、快捷键', (t) => {
  inChinese(t);
  assert.deepEqual(H.ECHO_GRADES.map((g) => g.id), ['again', 'hard', 'good', 'easy']);
  assert.deepEqual(H.ECHO_GRADES.map((g) => g.key), ['1', '2', '3', '4']);
  assert.deepEqual(H.ECHO_GRADES.map((g) => g.label), ['忘了', '模糊', '记得', '很简单']);
});

// ---------- CSP / HTML 静态检查（script-src 'self'） ----------
const htmlFiles = fs.readdirSync(UI).filter((f) => f.endsWith('.html'));
assert.ok(htmlFiles.length > 0, 'ui/ 下应该有 html 文件');

test('所有 ui/*.html 无内联 <script> 体', () => {
  for (const f of htmlFiles) {
    const html = fs.readFileSync(path.join(UI, f), 'utf8');
    const tags = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) || [];
    for (const tag of tags) {
      assert.match(tag, /<script\b[^>]*\bsrc\s*=/i, `${f}: <script> 必须有 src 属性`);
      const body = tag.replace(/^<script\b[^>]*>/i, '').replace(/<\/script>$/i, '');
      assert.equal(body.trim(), '', `${f}: <script> 不允许有内联脚本体`);
    }
    // 没有漏掉闭合的非成对 script 标签或缺 src 的标签
    const stray = html.match(/<script\b(?![^>]*\bsrc\s*=)[^>]*>/gi) || [];
    assert.deepEqual(stray, [], `${f}: 存在没有 src 的 <script> 标签`);
  }
});

test('所有 ui/*.html 无 on*= 内联事件', () => {
  for (const f of htmlFiles) {
    const html = fs.readFileSync(path.join(UI, f), 'utf8');
    const m = html.match(/\son[a-zA-Z]+\s*=/g) || [];
    assert.deepEqual(m, [], `${f}: 存在内联事件处理器 ${m}`);
  }
});

test('HTML 引用的本地 script/link 资源都真实存在', () => {
  const refRe = /<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  for (const f of htmlFiles) {
    const html = fs.readFileSync(path.join(UI, f), 'utf8');
    const refs = [...html.matchAll(refRe)].map((m) => m[1])
      .filter((r) => !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(r)); // 跳过外链/协议相对
    assert.ok(refs.length > 0, `${f}: 应该至少引用一个本地资源`);
    for (const r of refs) {
      assert.ok(fs.existsSync(path.join(UI, r)), `${f}: 引用的 ${r} 不存在`);
    }
  }
});

// ---------- v0.7.0：结构性 XSS 门禁与接口校验 ----------
test('ui/**/*.js 不存在 innerHTML / eval 等注入面', () => {
  const jsFiles = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith('.js')) jsFiles.push(p);
    }
  };
  walk(UI);
  assert.ok(jsFiles.length > 0, 'ui/ 下应该有 js 文件');
  // HTML 注入 / 动态代码执行的全部门面，一处都不许出现
  const SINKS = ['.innerHTML', '.outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function'];
  for (const f of jsFiles) {
    const src = fs.readFileSync(f, 'utf8');
    for (const s of SINKS) {
      assert.ok(!src.includes(s), `${path.relative(ROOT, f)} 含有危险注入面 ${s}`);
    }
  }
});

test('escapeHtml 挡住常见 XSS payload', () => {
  for (const payload of [
    '<img src=x onerror=alert(1)>',
    '"><script>alert(1)</script>',
    "'><svg onload=alert(1)>",
    '<a href="javascript:alert(1)">x</a>',
    '&#60;img&#62;<b onmouseover=alert(1)>',
  ]) {
    const out = H.escapeHtml(payload);
    assert.ok(!out.includes('<'), `${payload} → ${out}`);
    assert.ok(!out.includes('>'), `${payload} → ${out}`);
    assert.ok(!out.includes('"'), `${payload} → ${out}`);
    assert.ok(!out.includes("'"), `${payload} → ${out}`);
  }
});

test('endpointUrlError 接口安全门（与后端口径一致）', () => {
  // https 永远放行
  assert.equal(H.endpointUrlError('https://api.openai.com/v1', false), null);
  // 本机 http 放行（本地 Ollama / LM Studio）
  for (const u of ['http://localhost:11434/v1', 'http://127.0.0.1:8080', 'http://[::1]:11434', 'http://127.15.9.3:1234']) {
    assert.equal(H.endpointUrlError(u, false), null, u);
  }
  // 非本机 http 默认拒绝，显式勾选后放行
  assert.match(H.endpointUrlError('http://example.com/v1', false), /HTTPS|HTTP/);
  assert.equal(H.endpointUrlError('http://example.com/v1', true), null);
  // 非 HTTP(S) 协议 / 内嵌凭证 / 空白与控制字符注入全部拒绝
  for (const u of [
    'file:///etc/passwd', 'ftp://x.com', 'javascript:alert(1)', 'data:text/html,x',
    'api.openai.com', '', '   ', 'https://user:pass@api.example.com/v1',
    'https://x.com/v1\r\nHost:evil', 'https://x.com/a b',
  ]) {
    assert.ok(H.endpointUrlError(u, false), `${JSON.stringify(u)} 应被拒绝`);
  }
});

test('validateSettings 拦下非本机 http', () => {
  const base = { base_url: 'http://proxy.evil.com/v1', model: 'm', temperature: '0.2', hotkeys: [] };
  assert.match(H.validateSettings(base), /HTTP/);
  assert.equal(H.validateSettings({ ...base, allow_insecure_http: true }), null);
});

test('Cargo.toml 与 tauri.conf.json 版本一致', () => {
  const cargo = fs.readFileSync(path.join(ROOT, 'src-tauri', 'Cargo.toml'), 'utf8');
  const tauri = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const cargoVersion = cargo.match(/^version\s*=\s*"([^"]+)"/m)[1];
  assert.equal(tauri.version, cargoVersion);
});

// ---------- v0.7.2：分层 Esc 与键盘优先 ----------

test('resolveEscAction 分层解析：一次只退一步', () => {
  // 行内编辑器开着 → 先关编辑器
  assert.equal(H.resolveEscAction({ editorOpen: true, view: 'main' }), 'close-overlay');
  // 弹层（恢复备份条）开着 → 先关弹层
  assert.equal(H.resolveEscAction({ modalOpen: true, view: 'lexicon' }), 'close-overlay');
  // 周报预览是一层 → 先关预览
  assert.equal(H.resolveEscAction({ view: 'report' }), 'close-overlay');
  // 点词下钻 → 返回整句
  assert.equal(H.resolveEscAction({ drilledDown: true, view: 'main' }), 'back-to-sentence');
  // 二级视图 → 回主视图
  for (const v of ['settings', 'lexicon', 'review']) {
    assert.equal(H.resolveEscAction({ view: v }), 'back-to-main', v);
  }
  // 主视图无事可做 → 隐藏窗口
  assert.equal(H.resolveEscAction({ view: 'main' }), 'hide-window');
  assert.equal(H.resolveEscAction({}), 'hide-window');
  assert.equal(H.resolveEscAction(null), 'hide-window');
  // 优先级：编辑器 > 弹层 > 下钻 > 视图 > 隐藏
  assert.equal(H.resolveEscAction({ editorOpen: true, drilledDown: true, view: 'lexicon' }), 'close-overlay');
  assert.equal(H.resolveEscAction({ drilledDown: true, view: 'settings' }), 'back-to-sentence');
  assert.ok(H.ESC_ACTIONS.includes(H.resolveEscAction({ view: 'main' })));
});

test('isEditableTarget / shouldSuppressShortcut 输入控件让位', () => {
  for (const t of ['INPUT', 'input', 'TEXTAREA', 'TextArea', 'SELECT', 'Select']) {
    assert.ok(H.isEditableTarget(t), t);
    assert.ok(H.shouldSuppressShortcut(t, 'p', true), t);
    assert.ok(!H.shouldSuppressShortcut(t, 'Escape', false), t);
    assert.ok(!H.shouldSuppressShortcut(t, 'Enter', true), t);
  }
  for (const t of ['BUTTON', 'DIV', undefined, null]) assert.ok(!H.isEditableTarget(t));
  // 输入框里：普通键、⌘C、⌘B、⌘1 全部让位
  assert.ok(H.shouldSuppressShortcut('INPUT', 'c', true));
  assert.ok(H.shouldSuppressShortcut('TEXTAREA', '1', true));
  assert.ok(H.shouldSuppressShortcut('SELECT', ' ', false));
  assert.ok(H.shouldSuppressShortcut('INPUT', 'r', true));
  // 但 Esc 和 ⌘↩ 永远生效（关编辑器 / 重新翻译）
  assert.ok(!H.shouldSuppressShortcut('TEXTAREA', 'Escape', false));
  assert.ok(!H.shouldSuppressShortcut('INPUT', 'Enter', true));
  // 非输入控件：什么都不拦
  assert.ok(!H.shouldSuppressShortcut('DIV', 'c', true));
  assert.ok(!H.shouldSuppressShortcut('BODY', '1', true));
});

test('viewForShortcut ⌘1-4 视图路由', () => {
  assert.equal(H.viewForShortcut('1'), 'main');      // 翻译结果
  assert.equal(H.viewForShortcut('2'), 'lexicon');   // 遇见本
  assert.equal(H.viewForShortcut('3'), 'review');    // 回响复习
  assert.equal(H.viewForShortcut('4'), 'history');   // 历史记录
  assert.equal(H.viewForShortcut('5'), null);
  assert.equal(H.viewForShortcut('b'), null);
  assert.equal(H.viewForShortcut(''), null);
});

test('hotkeyGlyphs 把快捷键渲染成按键序列', () => {
  assert.deepEqual(H.hotkeyGlyphs('CommandOrControl+Shift+1'), ['⌘', '⇧', '1']);
  assert.deepEqual(H.hotkeyGlyphs('Alt+Space'), ['⌥', '␣']);
  assert.deepEqual(H.hotkeyGlyphs('CmdOrCtrl+Shift+2'), ['⌘', '⇧', '2']);
  assert.deepEqual(H.hotkeyGlyphs('shift+cmdorcontrol+digit1'.replace('digit', '')), ['⇧', '⌘', '1']);
  assert.deepEqual(H.hotkeyGlyphs(''), []);
  assert.deepEqual(H.hotkeyGlyphs(null), []);
  // 未知键名保留原名（如 F5、Digit9 不会被吃掉）
  assert.deepEqual(H.hotkeyGlyphs('CommandOrControl+F5'), ['⌘', 'F5']);
});

// ---------- v0.7.2：可访问性静态门禁 ----------

test('无可见文字的 <button> 必须有 aria-label', () => {
  const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  for (const f of htmlFiles) {
    const html = fs.readFileSync(path.join(UI, f), 'utf8');
    for (const m of html.matchAll(btnRe)) {
      const [full, attrs, inner] = m;
      const text = inner.replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/gi, '').trim();
      if (!text) {
        assert.match(attrs, /\baria-label\s*=\s*["'][^"']+["']/i, `${f}: 无文字按钮缺 aria-label → ${full.slice(0, 80)}`);
      }
    }
  }
});

test('style.css 与 lens.css 都声明 prefers-reduced-motion', () => {
  for (const f of ['style.css', 'lens.css']) {
    const css = fs.readFileSync(path.join(UI, f), 'utf8');
    assert.match(css, /@media[^{]*prefers-reduced-motion\s*:\s*reduce/i, `${f} 缺少 prefers-reduced-motion`);
  }
});

test('动态区域有 aria-live / role，图标按钮有 aria-label', () => {
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  // 流式译文、状态行、错误框、遇见提示、老朋友命中都是动态区
  for (const id of ['translation', 'status', 'collected', 'hits']) {
    const re = new RegExp(`id="${id}"[^>]*aria-live`, 'i');
    assert.match(html, re, `#${id} 缺 aria-live`);
  }
  assert.match(html, /id="error"[^>]*role="alert"/i);
  const lens = fs.readFileSync(path.join(UI, 'lens.html'), 'utf8');
  assert.match(lens, /id="tr"[^>]*aria-live/i);
});

test('键盘焦点样式存在（:focus-visible）', () => {
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  assert.match(css, /:focus-visible/);
});

// ---------- v0.7.3：历史 v2 筛选 + 朗读语言猜测 ----------

test('filterHistory 搜索覆盖原文/译文/来源应用', () => {
  const entries = [
    { id: 1, source: 'hello world', result: '你好世界', mode: 'translate', app: 'Safari', pinned: false, ts: 1 },
    { id: 2, source: 'ubiquitous', result: '无处不在的', mode: 'dict', app: 'Books', pinned: true, ts: 2 },
    { id: 3, source: 'take off', result: '起飞', mode: 'dict', app: 'Safari', pinned: false, ts: 3 },
    { id: 4, source: 'good morning', result: '早上好', mode: 'translate', app: 'Chrome', pinned: false, ts: 4 },
  ];
  const ids = (l) => l.map((h) => h.id);
  // 搜原文 / 译文 / 应用名（大小写不敏感）
  assert.deepEqual(ids(H.filterHistory(entries, { query: 'hello' })), [1]);
  assert.deepEqual(ids(H.filterHistory(entries, { query: '起飞' })), [3]);
  assert.deepEqual(ids(H.filterHistory(entries, { query: 'safari' })).sort(), [1, 3]);
  assert.deepEqual(ids(H.filterHistory(entries, { query: '  ' })), [1, 2, 3, 4]);
  // 查词 / 句译 / 已固定 / 全部
  assert.deepEqual(ids(H.filterHistory(entries, { filter: 'dict' })).sort(), [2, 3]);
  assert.deepEqual(ids(H.filterHistory(entries, { filter: 'translate' })).sort(), [1, 4]);
  assert.deepEqual(ids(H.filterHistory(entries, { filter: 'pinned' })), [2]);
  assert.deepEqual(ids(H.filterHistory(entries, { filter: 'all' })), [1, 2, 3, 4]);
  // 组合：筛选 + 搜索
  assert.deepEqual(ids(H.filterHistory(entries, { filter: 'dict', query: 'safari' })), [3]);
  assert.deepEqual(ids(H.filterHistory(entries, { filter: 'pinned', query: 'zzz' })), []);
  // 非法筛选值回退 all；空入参不炸
  assert.deepEqual(ids(H.filterHistory(entries, { filter: 'nonsense' })), [1, 2, 3, 4]);
  assert.deepEqual(H.filterHistory(null), []);
  assert.deepEqual(H.filterHistory([], { query: 'x' }), []);
});

test('snapshot history search agrees with a fresh scan after edits, filter changes and empty results', () => {
  const records = Object.freeze([
    { id: '9007199254740993', source: 'Alpha', result: 'BETA', app: 'Books', pinned: true, mode: 'dict' },
    { id: '2', source: 'Alphabet', result: '繁體', app: 'Mail', mode: 'translate' },
    { id: '1', source: 'ΟΟΣΑ', result: '简体', app: 'ALPHA', mode: 'subtitle' },
    { id: '0', source: 'A\0B', result: 'İstanbul', pinned: true },
  ].map(Object.freeze));
  const search = H.createHistorySearch(records);
  for (const [query, indices, filter] of [
    ['', '0123'], [' AL ', '012'], ['alp', '012'], ['alpha', '0', 'dict'],
    ['alpha', '12', 'translate'], ['alphabet', '1'], ['ALPHA', '012'],
    ['alpha', '0', 'pinned'], ['alpha', '012', 'invalid'], ['bet', '01'],
    ['beta', '0'], ['betamail', ''], ['a\0b', '3'], ['a\0beta', ''],
    ['İS', '3'], ['ΟΟΣ', ''], ['ΟΟΣΑ', '2'], ['\u0085', ''], ['\uFEFF繁', '1'],
    ['简', '2'], ['never', ''], ['never here', ''], ['b', '013'],
    ['  ', '03', 'pinned'], ['', '123', 'translate'], ['', '0123'], [null, '0123'],
  ]) {
    const expected = Array.from(indices, index => records[index]);
    assert.deepEqual(H.filterHistory(records, { query, filter }), expected);
    const actual = search({ query, filter });
    assert.deepEqual(actual, expected);
    actual.forEach((row, i) => assert.equal(row, expected[i]));
  }
  assert.deepEqual(H.createHistorySearch([])(), []);
});

test('history search skips text on empty queries and rules out rejected rows on refinement', () => {
  let reads = 0;
  const search = H.createHistorySearch([
    { source: 'match' }, { get source() { reads++; return 'other'; } },
  ]);
  assert.equal(search().length, 2);
  assert.equal(reads, 0);
  assert.equal(search({ query: 'ma' }).length, 1);
  assert.equal(reads, 1);
  assert.equal(search({ query: ' MAT ' }).length, 1);
  assert.equal(reads, 1);
  assert.equal(search({ query: 'other' }).length, 1);
  assert.equal(reads, 1);
});

test('history backspace and branching reuse only compatible positions and return independent arrays', () => {
  const records = [
    { source: 'alpha', mode: 'dict', pinned: true },
    { source: 'Alpine', mode: 'subtitle' },
    { source: 'beta', mode: 'translate' },
    { result: 'gamma', app: 'Books' },
  ].map(Object.freeze);
  const visits = [];
  const search = H.createHistorySearch(new Proxy(Object.freeze(records), {
    get(rows, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) visits.push(Number(key));
      return rows[key];
    },
  }));
  function check(query, filter, expected, read) {
    visits.length = 0;
    const result = search({ query, filter });
    assert.deepEqual(visits, read);
    assert.equal(result.length, expected.length);
    expected.forEach((n, i) => assert.equal(result[i], records[n]));
    result.splice(0, result.length, records[3]);
  }
  check('Al', 'all', [0, 1], [0, 1, 2, 3]);
  check('alpha', 'all', [0], [0, 1]);
  check('alpi', 'all', [1], [0, 1]); // sibling edit
  check('  AL ', 'all', [0, 1], [0, 1]);
  check('al', 'dict', [0], [0, 1]);
  check('al', 'translate', [1], [0, 1]);
  check('al', 'all', [0, 1], [0, 1, 2, 3]); // oldest scan evicted
  check('none', 'pinned', [], [0, 1, 2, 3]);
  check('NONE', 'pinned', [], []);
  check('none!', 'pinned', [], []);
  check('none!', 'all', [], [0, 1, 2, 3]);
});

test('history exact repeats restore scattered positions and duplicates after result mutation', () => {
  const shared = Object.freeze({ app: 'Reader', pinned: true });
  const records = Object.freeze(Array.from({ length: 200 }, (_, i) =>
    i % 5 === 0 ? shared : Object.freeze({ source: 'READ ' + i, pinned: i % 2 === 0 })));
  const search = H.createHistorySearch(records);
  for (const [query, filter] of [['read', 'all'], ['read', 'pinned'], ['reader', 'all'], ['absent', 'all']]) {
    const expected = records.filter(row => (filter === 'all' || row.pinned) &&
      (row.source || row.app).toLowerCase().includes(query));
    const first = search({ query, filter });
    first.splice(0, first.length, shared);
    const again = search({ query: ' ' + query.toUpperCase() + ' ', filter });
    assert.notEqual(again, first);
    assert.equal(again.length, expected.length);
    expected.forEach((row, i) => assert.equal(again[i], row));
  }
});

test('history lowercase shortcut preserves Unicode mappings inside mixed scripts in every field', () => {
  for (const [text, query] of [
    ['中文ＡＢＣ。', 'ａｂｃ'], ['漢İ字', 'i\u0307'], ['中文ẞ。', 'ß'], ['あΣい', 'σ'],
    ['繁體𐐀字', '𐐨'], ['中文ABC！', 'abc'], ['中文abc！', 'ABC'], ['A繁體Z', 'a繁體z'],
    ['中\u212A文', 'k'], ['字幕テスト', 'テスト'], ['中\0文', '\0文'],
  ]) {
    for (const field of ['source', 'result', 'app']) {
      const rows = [{ [field]: text }, { source: 'unrelated' }];
      const search = H.createHistorySearch(rows);
      assert.deepEqual(search({ query }), [rows[0]]);
      assert.deepEqual(search({ query: text }), [rows[0]]);
    }
  }
});

test('history search switches between literal and lowercase comparisons across edits and filters', () => {
  const rows = [
    { source: 'İ書籤K', result: 'メモ', mode: 'dict' },
    { source: '書籤Ｋ', result: '書籤Kiwi', mode: 'subtitle', pinned: true },
    { source: '書', result: '籤', app: '書籤K', mode: 'translate' },
    { source: '書籤', result: 'K', app: 'メモ' },
    { source: '書', result: '籤K' },
  ].map(Object.freeze);
  const search = H.createHistorySearch(rows);
  for (const [query, ids, filter] of [
    [' 書籤 ', '0123'], ['書籤k', '012'], ['書籤KI', '1'], ['書籤', '0123'],
    ['書籤k', '12', 'translate'], ['書籤', '1', 'pinned'], ['書籤ｋ', '1'],
    ['\u0307書籤', '0'], ['İ書籤', '0'], ['メモ', '03'], ['メモ', '0', 'dict'],
    ['書籤', '0123'], ['書籤K', '012'], ['書籤', '0123'],
  ]) {
    const actual = search({ query, filter });
    assert.equal(actual.length, ids.length);
    actual.forEach((row, index) => assert.equal(row, rows[ids[index]]));
    actual.length = 0;
  }
});

test('literal history queries preserve field boundaries, coercion and late matches', () => {
  const rows = [
    { source: '1'.repeat(256) + '12-1', result: null },
    { source: 0, result: 123, app: '【简体】' },
    { source: '12-', result: '1', app: 123 },
    { source: '１２３！？', result: '１２', app: '３' },
    { source: '【简', result: '体】', app: '1简体-7' },
  ];
  const search = H.createHistorySearch(rows);
  for (const [query, ids] of [
    ['12', '012'], ['12-1', '0'], ['123', '12'], ['0', ''], ['【简体】', '1'],
    ['１', '3'], ['１２３！？', '3'], ['1简体', '4'], ['简体', '14'], ['简体-7', '4'], ['【简体', '1'],
  ]) {
    const expected = Array.from(ids, i => rows[i]);
    assert.deepEqual(search({ query }), expected);
    assert.deepEqual(H.filterHistory(rows, { query }), expected);
  }
});

test('history search verifies the whole term after early, overlapping and missing endings', () => {
  for (const [query, match, miss] of [
    ['AbA', 'aaaba', 'aabba'],
    ['  ABC  ', 'cccbcabC', 'ccccacb'],
    ['1a1', '111a1', '1111'],
    ['EnD。', '。。。End。', 'end.'],
    ['note-7', '7'.repeat(512) + 'NOTE-7', 'note-8 note-17'],
    ['Été', 'été', 'ét'],
    ['aİ', 'aI\u0307', 'ai'],
    ['i\u0307', 'İ', 'i'],
    ['x\0', '\0x\0', 'x'],
    ['a😃', '😃a😃', 'a😄'],
    ['a\uDE03', 'a\uDE03', 'a😃'],
    ['字幕e', '字幕E', '字幕'],
  ]) {
    for (const field of ['source', 'result', 'app']) {
      const records = [{ [field]: miss }, { [field]: match }, { [field]: match + miss }];
      const search = H.createHistorySearch(records);
      const expected = records.slice(1);
      assert.deepEqual(search({ query }), expected);
      assert.deepEqual(H.filterHistory(records, { query }), expected);
      assert.deepEqual(search({ query: query.trim().toLowerCase() }), expected);
    }
  }
});

test('long history searches preserve case mappings and offsets before and after folding', () => {
  for (const [query, match, miss] of [
    ['ai\u0307b', 'AİB', 'AIB'], ['ai\u030712', 'Aİ12', 'Aİ21'],
    ['kettle', 'KETTLE', 'KETT LE'], ['i', 'İ', 'ı'],
    ['aς', 'AΣ', 'AΣΑ'], ['a𐐨', 'A𐐀', 'A𐐁'],
    ['aaba', 'ABAAABA', 'ABAAB'], ['note-12', '12 NOTE-12', 'NOTE-21 12'],
    ['wire', 'WIRE', 'WIDE'], ['the', 'THE', 'TEN'],
    ['part。１', 'PART。１', 'part。1'], ['id11', '111ID111', 'ID1 11'],
  ]) {
    for (const field of ['source', 'result', 'app']) {
      for (const size of [255, 256, 4096]) {
        const rows = [miss, match].map(value => ({ [field]: value.padEnd(size, '。') }));
        const search = H.createHistorySearch(rows);
        assert.deepEqual(search({ query }), [rows[1]], query);
        // Force a full lowercase pass, then change the filter to bypass
        // the exact-result cache without changing the expected match.
        assert.deepEqual(search({ query: '。a' }), []);
        assert.deepEqual(search({ query, filter: 'translate' }), [rows[1]], query);
      }
    }
  }
});

test('a skipped long field is still searchable after changes of term, field and filter', () => {
  const pad = '摘要 '.repeat(128);
  const rows = [
    { source: pad + 'BIRD-12', result: pad + 'FOLD', mode: 'dict' },
    { source: pad + 'bird-', result: '12' + pad + 'Bird-13', mode: 'subtitle', pinned: true },
    { source: pad + 'Bird-13', result: pad + 'bird-12', app: 'Books' },
    { source: pad + 'bird-', result: '12' + pad, app: 'BIRD-12', pinned: true },
    { source: pad + 'bird-', result: '12' + pad, app: 'Mail' },
  ].map(Object.freeze);
  const search = H.createHistorySearch(rows);
  for (const [query, ids, filter] of [
    ['zip-99', ''], ['quiet', ''], ['BIRD-12', '023'], ['bird-13', '12'],
    ['bird-1', '0123'], ['bird-12', '23', 'translate'], ['bird-12', '3', 'pinned'],
    ['bird-', '01234'], ['bird-12', '023'], ['fold', '0'], ['books', '2'], ['mail', '4'],
  ]) {
    const result = search({ query, filter });
    assert.equal(result.length, ids.length, query);
    result.forEach((row, i) => assert.equal(row, rows[ids[i]], query));
    result.length = 0;
  }
});

test('history search keeps later fields eligible after incomplete matches and edits', () => {
  const prefix = 'take 1 note '.repeat(350);
  const rows = [
    { source: prefix + 'page', result: '1', app: 'Books' },
    { source: prefix + 'pale1', result: 'See PAGE1', app: 'Notes', mode: 'subtitle' },
    { source: 'page12', result: 'pale1', app: 'Books', mode: 'dict' },
    { source: prefix, result: 'pale1', app: 'Page12', pinned: true },
  ];
  const search = H.createHistorySearch(rows);
  for (const [query, filter, ids] of [
    ['page', 'all', [0, 1, 2, 3]], ['page1', 'all', [1, 2, 3]], ['page12', 'all', [2, 3]],
    ['PAGE1', 'translate', [1, 3]], ['page12', 'pinned', [3]], ['page1', 'all', [1, 2, 3]],
    ['pale1', 'all', [1, 2, 3]], ['PALE1', 'dict', [2]], ['page', 'all', [0, 1, 2, 3]],
  ]) {
    const matches = search({ query, filter });
    assert.equal(matches.length, ids.length);
    ids.forEach((id, index) => assert.equal(matches[index], rows[id]));
  }
});

function trackedHistory(entries) {
  const visits = [];
  const search = H.createHistorySearch(new Proxy(entries, {
    get(rows, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) visits.push(Number(key));
      return rows[key];
    },
  }));
  return { search, visits };
}

test('number jumps reuse only digits absent from every field of this snapshot', () => {
  let reads = 0;
  const row = Object.freeze({
    get source() { reads++; return '文'.repeat(300) + 'ref-123'; },
    get result() { reads++; return 'A'.repeat(300) + 'note-08'; },
    get app() { reads++; return 'Book-51 7'; },
  });
  const search = H.createHistorySearch([row]);
  search({ query: 'never', filter: 'pinned' });
  // The 7 is present in the app. Only the trailing 9 can be ruled out.
  assert.deepEqual(search({ query: 'item-79' }), []);
  assert.equal(reads, 3);
  reads = 0;
  for (const query of ['x-90', 'y-192', 'z-9123456780', 'a99', 'b-0090']) {
    assert.deepEqual(search({ query }), []);
  }
  assert.equal(reads, 0);
  // Skipping a row for 9 says nothing about the other digits.
  for (const query of [' REF-123 ', 'note-08', 'Book-51']) {
    assert.equal(search({ query })[0], row);
  }
  const replacement = { source: 'x-90' };
  assert.equal(H.createHistorySearch([replacement])({ query: 'x-90' })[0], replacement);
});

test('later number jumps learn all missing digits up to 64 folded code units', () => {
  for (const size of [64, 65]) {
    // İ expands by one code unit when the first search fills the caches.
    const row = Object.freeze({
      source: '文'.repeat(size - 13) + 'İD-12', result: 'R-34', app: 'A56',
    });
    const { search, visits } = trackedHistory([row]);
    search({ query: 'initial' });
    for (const query of ['old-79', 'new-80']) {
      visits.length = 0;
      assert.deepEqual(search({ query }), []);
      assert.deepEqual(visits, [0]);
    }
    // Neither jump ended in 7. Only the shorter row already ruled it out.
    visits.length = 0;
    assert.deepEqual(search({ query: 'next-27' }), []);
    assert.deepEqual(visits, size === 64 ? [] : [0]);
    for (const query of ['İD-12', 'R-34', 'A56']) {
      assert.equal(search({ query })[0], row);
    }
  }
});

test('a partial field cache never supplies a complete digit mask', () => {
  let reads = 0;
  const row = {
    source: 'Note-11',
    get result() { reads++; return 'Info-33'; },
    get app() { reads++; return 'App-77'; },
  };
  const search = H.createHistorySearch([row]);
  assert.equal(search({ query: 'Note' })[0], row);
  assert.equal(reads, 0);
  for (const query of ['old-24', 'new-65']) assert.deepEqual(search({ query }), []);
  assert.equal(reads, 4);
  assert.equal(search({ query: 'app-77' })[0], row);
  assert.equal(search({ query: 'info-33' })[0], row);
});

test('complete digit masks preserve repeats, field boundaries and folded cache hits', () => {
  const rows = [
    { source: 'İtem-00', result: 'item-11', app: 'ITEM-22' },
    { source: 'ITEM-0', result: '0', app: 'item-００' },
    { source: '0123456789', result: 'item-99', app: 'Item-00' },
    { source: '００', result: null, app: 11 },
  ].map(Object.freeze);
  const search = H.createHistorySearch(rows);
  for (const [query, ids] of [
    ['initial', ''], ['no-57', ''], ['other-68', ''], ['item-00', '2'],
    ['İTEM-00', '0'], ['item-11', '0'], ['item-22', '0'], ['item-99', '2'],
    ['11', '03'], ['00', '02'], ['item-００', '1'], ['0123456789', '2'],
  ]) {
    const matches = search({ query });
    assert.deepEqual(matches, Array.from(ids, id => rows[id]), query);
    matches.forEach((value, index) => assert.equal(value, rows[ids[index]]));
  }
});

test('jumping between numbered terms checks the full folded term in one field', () => {
  const rows = [
    { source: 'İD-42', mode: 'dict' },
    { source: 'İD-4', result: '2', app: '42' },
    { source: '42', result: '文'.repeat(256) + 'İD-42', mode: 'subtitle' },
    { result: 'ＩＤ-４２', app: 'İD-42', pinned: true },
    { source: 'İD-４２', result: 42, app: null },
    { source: '42', result: 'İD-24', app: 'İD-43' },
  ].map(Object.freeze);
  const search = H.createHistorySearch(rows);
  for (const [query, ids, filter] of [
    ['42', '12345', 'translate'], ['missing-12', ''], ['other-84', ''],
    [' i\u0307D-42 ', '023'], ['id-42', ''], ['İD-42', '3', 'pinned'],
    ['İD-24', '5'], ['İD-43', '5'], ['İD-４２', '4'], ['42', '012345'],
    ['İD-42', '23', 'translate'], ['İD-42', '0', 'dict'],
  ]) {
    const matches = search({ query, filter });
    assert.equal(matches.length, ids.length, query);
    matches.forEach((row, i) => assert.equal(row, rows[ids[i]]));
    matches.length = 0;
  }
});

test('history reuses a selective prefix after a final edit, including an empty candidate set', () => {
  const entries = Array.from({ length: 32 }, () => ({ source: 'routeX' }));
  entries[0] = { source: 'Route A' };
  entries[1] = { source: 'Route X', result: 'Route C' };
  entries[2] = { app: 'ROUTE B' };
  entries[3] = { source: 'route ', result: 'c', app: 'Route C' };
  const { search, visits } = trackedHistory(entries);
  assert.deepEqual(search({ query: 'Route A' }), [entries[0]]);
  const second = search({ query: ' ROUTE B ' });
  assert.deepEqual(second, [entries[2]]);
  second.length = 0;
  search({ query: 'unrelated' });
  visits.length = 0;
  const third = search({ query: 'route c' });
  assert.deepEqual(visits, [0, 1, 2, 3]); // Keep the space at the end of the prefix.
  assert.deepEqual(third, [entries[1], entries[3]]);
  assert.equal(third[1], entries[3]);
  assert.deepEqual(search({ query: 'route b' }), [entries[2]]);
  for (const query of ['absent-a', 'absent-b']) assert.deepEqual(search({ query }), []);
  visits.length = 0;
  assert.deepEqual(search({ query: 'absent-c' }), []);
  assert.deepEqual(visits, []);
});

test('history abandons broad prefixes without losing late hits or borrowing a narrower filter', () => {
  const entries = Array.from({ length: 32 }, () => ({ source: 'Gate A', mode: 'translate' }));
  entries[31] = { source: 'Gate C', app: 'Gate D', mode: 'subtitle', pinned: true };
  const { search, visits } = trackedHistory(entries);
  for (const query of ['gate a', 'gate b']) assert.deepEqual(search({ query, filter: 'dict' }), []);
  assert.deepEqual(search({ query: 'gate c' }), [entries[31]]);
  assert.deepEqual(search({ query: 'gate b' }), []);
  visits.length = 0;
  assert.deepEqual(search({ query: 'gate d' }), [entries[31]]);
  assert.equal(visits.length, entries.length); // No repeated attempt to build the broad prefix.
  assert.deepEqual(search({ query: 'gate c', filter: 'pinned' }), [entries[31]]);
  assert.deepEqual(search({ query: 'gate d', filter: 'translate' }), [entries[31]]);
  assert.deepEqual(search({ query: 'gate a' }), entries.slice(0, 31));
});

test('history limits prefix reuse to four recent scans and queries of at least four code units', () => {
  const entries = Array.from({ length: 16 }, () => ({ source: 'other' }));
  entries[15] = { source: 'id3', result: 'id-3', app: 'id-4' };
  const { search, visits } = trackedHistory(entries);
  for (const query of ['id1', 'id2']) assert.deepEqual(search({ query }), []);
  visits.length = 0;
  assert.deepEqual(search({ query: 'id3' }), [entries[15]]);
  assert.equal(visits.length, entries.length);
  for (const query of ['id-1', 'id-2']) assert.deepEqual(search({ query }), []);
  visits.length = 0;
  assert.deepEqual(search({ query: 'id-3' }), [entries[15]]);
  assert.deepEqual(visits, [15]);
  for (const query of ['red', 'blue', 'green', 'gray']) assert.deepEqual(search({ query }), []);
  visits.length = 0;
  assert.deepEqual(search({ query: 'id-4' }), [entries[15]]);
  assert.equal(visits.length, entries.length);
});

test('history uses already folded prefixes and verifies each complete term within one field', () => {
  for (const [prefix, endings] of [
    ['XΟΣ', 'ΑΒΓ'], ['İD-', '123'], ['資料庫', 'ABK'], ['ab', '𐐀𐐁𐐂'],
  ]) {
    const terms = Array.from(endings, suffix => prefix + suffix);
    const entries = Array.from({ length: 32 }, () => ({ source: 'other' }));
    entries[0] = { source: '文'.repeat(256) + terms[0] };
    entries[1] = { result: terms[1] };
    entries[2] = { app: terms[2] };
    entries[3] = { source: prefix, result: Array.from(endings)[2] };
    const search = H.createHistorySearch(entries);
    terms.forEach((query, i) => assert.deepEqual(search({ query }), [entries[i]], query));
  }
});

test('the first change of tens uses the complete parent from the preceding digit edit', () => {
  const entries = Array.from({ length: 160 }, () => ({ source: 'other' }));
  entries[0] = { source: 'Shelf 00' };
  entries[1] = { app: 'Shelf 01' };
  entries[2] = { source: 'Shelf ', result: '10' };
  entries[3] = { source: 'İ'.repeat(256) + 'SHELF 10' };
  entries[159] = { result: 'Shelf 11', app: 'Shelf 10' };
  const { search, visits } = trackedHistory(entries);
  assert.deepEqual(search({ query: 'Shelf 00' }), [entries[0]]);
  const rows = search({ query: 'Shelf 01' });
  assert.deepEqual(rows, [entries[1]]);
  rows.length = 0;
  visits.length = 0;
  const result = search({ query: ' SHELF 10 ' });
  assert.deepEqual(visits, [0, 1, 2, 3, 159]);
  assert.deepEqual(result, [entries[3], entries[159]]);
  assert.equal(result[1], entries[159]);
});

test('a rejected numbered parent still allows a complete new tens group after the cutoff', () => {
  for (const cutoff of [10, 39, 40, 78]) {
    const entries = Array.from({ length: 80 }, () => ({ source: 'other' }));
    for (let i = 0; i < 10; i++) entries[i].source = i === 0 ? 'ID-00' : 'ID-90';
    entries[cutoff].result = 'ID-10';
    entries[79].app = 'ID-11';
    const { search, visits } = trackedHistory(entries);
    for (const query of ['id-00', 'id-01']) search({ query });
    assert.deepEqual(search({ query: 'id-10' }), [entries[cutoff]]);
    visits.length = 0;
    assert.deepEqual(search({ query: 'id-11' }), [entries[79]]);
    assert.deepEqual(visits, [cutoff, 79]);
  }
});

test('history only widens matching ASCII digit pairs of sufficient length and the same filter', () => {
  for (const [a, b, c, filter] of [
    ['id00', 'id01', 'id10'], ['id-0X', 'id-01', 'id-10'],
    ['id-００', 'id-０１', 'id-１０'], ['id-00', 'id-01', 'id-10', 'dict'],
  ]) {
    const entries = Array.from({ length: 80 }, () => ({ source: 'other', mode: 'dict' }));
    entries[79] = { result: c, mode: 'subtitle' };
    const { search, visits } = trackedHistory(entries);
    for (const query of [a, b]) search({ query, filter });
    visits.length = 0;
    assert.deepEqual(search({ query: c }), [entries[79]]);
    assert.deepEqual(visits.slice(0, entries.length), Array.from(entries.keys()));
  }
});

test('history reuses a numbered prefix across tens and narrows it within a single field', () => {
  const entries = Array.from({ length: 160 }, () => ({ source: 'routeX' }));
  entries[0] = { source: 'Route 00' };
  entries[1] = { result: 'Route 01' };
  entries[2] = { app: 'ROUTE 11' };
  entries[3] = { source: 'route ', result: '22' };
  entries[4] = { source: 'İ'.repeat(256) + 'ROUTE 22', mode: 'dict' };
  entries[159] = { source: 'route 21', result: 'route 22', mode: 'subtitle' };
  const { search, visits } = trackedHistory(entries);
  const parent = [0, 1, 2, 3, 4, 159];
  for (const suffix of ['00', '01', '10']) search({ query: 'Route ' + suffix });
  visits.length = 0;
  assert.deepEqual(search({ query: 'route 11' }), [entries[2]]);
  assert.deepEqual(visits, [...parent, 2]);
  visits.length = 0;
  const rows = search({ query: ' ROUTE 22 ' });
  assert.deepEqual(visits, parent);
  assert.deepEqual(rows, [entries[4], entries[159]]);
  rows.pop();
  assert.deepEqual(search({ query: 'route 21' }), [entries[159]]);
  visits.length = 0;
  assert.deepEqual(search({ query: 'route 23' }), []);
  assert.deepEqual(visits, [4, 159]);
  assert.equal(search({ query: 'route 22' })[1], entries[159]);
});

test('history bounds both numbered prefixes together and abandons overfull lists', () => {
  // 80 rows allow ten saved positions, including at most one per digit
  // in the estimate used before trying a wider prefix.
  for (const [total, first] of [[9, 1], [10, 1], [11, 1], [9, 2]]) {
    const entries = Array.from({ length: 80 }, (_, i) => ({
      source: i < first ? 'id-00' : i < total - 1 ? 'id-30' : 'other',
    }));
    entries[79] = { app: 'ID-12' };
    const { search, visits } = trackedHistory(entries);
    for (const query of ['id-00', 'id-01']) search({ query });
    visits.length = 0;
    assert.deepEqual(search({ query: 'id-10' }), []);
    if (first === 2) assert.equal(visits.length, entries.length);
    assert.deepEqual(search({ query: 'id-11' }), []);
    visits.length = 0;
    assert.deepEqual(search({ query: 'id-12' }), [entries[79]]);
    assert.equal(visits.length, total === 10 ? 10 : 1);
    visits.length = 0;
    assert.deepEqual(search({ query: 'id-31' }), []);
    if (total === 11) {
      // The parent overflowed. Scan once for id-3 and verify those nine positions.
      assert.deepEqual(visits, [...entries.keys(), 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    }
  }
});

test('history isolates empty numbered prefixes by filter and expires them after four scans', () => {
  const entries = Array.from({ length: 80 }, () => ({ source: 'other', mode: 'dict' }));
  entries[79] = { result: 'İD-32', mode: 'subtitle' };
  const { search, visits } = trackedHistory(entries);
  for (const query of ['İD-00', 'İD-01', 'İD-10']) search({ query, filter: 'dict' });
  visits.length = 0;
  assert.deepEqual(search({ query: 'İD-32', filter: 'dict' }), []);
  assert.deepEqual(visits, []);
  assert.deepEqual(search({ query: 'İD-32' }), [entries[79]]);
  for (const query of ['red', 'green', 'blue']) search({ query });
  visits.length = 0;
  assert.deepEqual(search({ query: 'İD-42', filter: 'dict' }), []);
  assert.equal(visits.length, entries.length);
});

test('a late prefix overflow keeps matches before, at and beyond the cutoff in order', () => {
  // Exercise a single edit, a delayed parent after a non-digit, and an early parent.
  for (const prior of [['Gate 1X'], ['Gate 0X', 'Gate 01'], ['Gate 11']]) {
    const numbered = prior[0] !== 'Gate 1X';
    const entries = Array.from({ length: 80 }, () => ({ source: 'other', mode: 'translate' }));
    const positions = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 56];
    for (const i of positions) entries[i].source = numbered ? 'Gate 99' : 'Gate 19';
    if (numbered) entries[0].source = prior[0];
    entries[4].result = 'GATE 10';
    entries[56].app = 'Gate 10';
    entries[57] = { source: 'Gate 10', mode: 'dict' };
    entries[79] = { source: 'gate 10', mode: 'subtitle' };
    const { search, visits } = trackedHistory(entries);
    const run = query => search({ query, filter: 'translate' });
    for (const query of prior) run(query);
    visits.length = 0;
    const rows = run('Gate 10');
    const expected = [entries[4], entries[56], entries[79]];
    assert.deepEqual(rows, expected);
    const indices = Array.from(entries.keys());
    assert.deepEqual(visits, [...indices.slice(0, 57), ...positions, ...indices.slice(57)]);
    rows.length = 0;
    visits.length = 0;
    assert.deepEqual(run('gate 10'), expected);
    assert.deepEqual(visits, [4, 56, 79]);
  }
});

test('isHistoryFilter 与 HISTORY_FILTERS 一致', () => {
  assert.deepEqual(H.HISTORY_FILTERS, ['all', 'pinned', 'dict', 'translate']);
  for (const f of H.HISTORY_FILTERS) assert.ok(H.isHistoryFilter(f), f);
  assert.ok(!H.isHistoryFilter('words'));
  assert.ok(!H.isHistoryFilter(''));
});

test('guessSpeechLang 按文字体系猜发音语言', () => {
  assert.equal(H.guessSpeechLang('hello world'), 'en-US');
  assert.equal(H.guessSpeechLang('the quick brown fox'), 'en-US');
  assert.equal(H.guessSpeechLang('こんにちは'), 'ja-JP');
  assert.equal(H.guessSpeechLang('今日は世界'), 'ja-JP'); // 汉字+假名 → 日文优先
  assert.equal(H.guessSpeechLang('안녕하세요'), 'ko-KR');
  assert.equal(H.guessSpeechLang('你好世界'), 'zh-CN');
  for (const kana of ['\u3040', '\u30ff']) {
    assert.equal(H.guessSpeechLang('한湖' + kana), 'ja-JP');
  }
  for (const hangul of ['\uac00', '\ud7af']) {
    assert.equal(H.guessSpeechLang('湖' + hangul), 'ko-KR');
  }
  assert.equal(H.guessSpeechLang('\u303f\u3100\uabff\ud7b0'), 'en-US');
  assert.equal(H.guessSpeechLang(''), 'en-US');
  assert.equal(H.guessSpeechLang(null), 'en-US');
});

// ---------- v0.7.3：新 UI 元素静态门禁 ----------

// ---------- v0.8.0：屏幕录制权限状态 ----------

test('screenPermissionStatus 授权态文案与语义', (t) => {
  inChinese(t);
  assert.deepEqual(H.screenPermissionStatus(true), { label: '已授权', ok: true });
  assert.deepEqual(H.screenPermissionStatus(false), { label: '未授权', ok: false });
  assert.deepEqual(H.screenPermissionStatus(null), { label: '检查中…', ok: null });
  assert.deepEqual(H.screenPermissionStatus(undefined), { label: '检查中…', ok: null });
  // 只有布尔 true/false 才判授权，其他假值都算「还没查」
  assert.deepEqual(H.screenPermissionStatus(0), { label: '检查中…', ok: null });
  assert.deepEqual(H.screenPermissionStatus(1), { label: '检查中…', ok: null });
});

test('屏幕录制权限 UI：引导卡与诊断面板都有状态位与直达按钮', () => {
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  // 引导卡第二步：权限状态标签 + 打开系统设置按钮（默认隐藏，未授权时亮出）
  assert.match(html, /id="onb-perm"[^>]*class="perm-tag"/);
  assert.match(html, /id="onb-perm-open"[^>]*>Open System Settings/);
  // 诊断面板：权限行 + 直达按钮（表单内必须 type="button"，不许误提交）
  assert.match(html, /id="diag-perm"[^>]*class="perm-tag"/);
  const openPermBtn = html.match(/<button\b[^>]*\bid="btn-open-perm"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(openPermBtn, '缺 #btn-open-perm 按钮');
  assert.match(openPermBtn[0], /type="button"/, '表单内按钮必须显式 type="button"');
  assert.match(openPermBtn[0], /Open System Settings/);
  // 设置页顶部权限横幅：一进设置就能看到，两个动作都在表单内显式 type="button"
  assert.match(html, /id="settings-perm-banner"[^>]*class="perm-banner"/);
  assert.match(html, /id="top-perm"[^>]*class="perm-tag"/);
  for (const id of ['btn-top-open-perm', 'btn-top-reveal-app']) {
    const btn = html.match(new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?</button>`));
    assert.ok(btn, `缺 #${id} 按钮`);
    assert.match(btn[0], /type="button"/, `#${id} 必须显式 type="button"`);
  }
  // 引导卡与错误条都提供「定位 Glance.app」兜底动作
  assert.match(html, /id="onb-perm-reveal"[^>]*>Show Glance\.app/);
  assert.match(html, /id="btn-reveal-app"[^>]*>Show Glance\.app/);
  assert.match(html, /id="error-perm-actions"[^>]*class="error-actions"/);
  assert.match(html, /id="btn-err-open-perm"[^>]*>Open System Settings/);
  assert.match(html, /id="btn-err-reveal-app"[^>]*>Show Glance\.app/);
});

test('权限缺失 UI 行为接线：引导卡、顶部横幅、错误动作与 Finder 定位', () => {
  const js = fs.readFileSync(path.join(UI, 'main.js'), 'utf8');
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  // tests/onboarding.test.js exercises visibility, async checks and all three panels.
  const { errorInfo } = require('../ui/lib/i18n.js');
  assert.equal(errorInfo('尚未获得「屏幕录制」权限').action, 'permission');
  assert.equal(errorInfo('接口错误: 屏幕录制').action, undefined);
  assert.match(js, /invoke\('reveal_app_in_finder'\)/);
  assert.match(js, /scrollTop = 0/);
  assert.match(js, /focus\(\{ preventScroll: true \}\)/);
  assert.match(css, /\.empty \{[^}]*overflow-y: auto/);
  assert.match(css, /\.perm-banner/);
});

test('权限状态样式类存在（ok=已授权 bad=未授权）', () => {
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  assert.match(css, /\.perm-tag\.ok/);
  assert.match(css, /\.perm-tag\.bad/);
});

test('历史页签有筛选胶囊与两段确认清空按钮', () => {
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  for (const f of ['all', 'pinned', 'dict', 'translate']) {
    assert.match(html, new RegExp(`data-hfilter="${f}"`), `缺 ${f} 筛选胶囊`);
  }
  assert.match(html, /id="hist-clear"[^>]*aria-label|id="hist-clear"/);
  // 结果页朗读按钮（图标级控件，必须有 aria-label）与收词按钮
  assert.match(html, /id="btn-speak"[^>]*aria-label="Read source aloud"/);
  assert.match(html, /id="btn-collect"/);
  // 方案快切下拉
  assert.match(html, /id="profile-quick"[^>]*aria-label/);
});

// ---------- v0.9.6：macOS 打包静态门禁（Info.plist / 图标 / capabilities） ----------

const TAURI_DIR = path.join(ROOT, 'src-tauri');
const tauriConf = JSON.parse(fs.readFileSync(path.join(TAURI_DIR, 'tauri.conf.json'), 'utf8'));

test('Info.plist 结构合法且含必备键', () => {
  const plist = fs.readFileSync(path.join(TAURI_DIR, 'Info.plist'), 'utf8');
  // XML/plist 骨架
  assert.match(plist, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(plist, /<!DOCTYPE plist PUBLIC "-\/\/Apple\/\/DTD PLIST 1\.0\/\/EN"/);
  assert.match(plist, /<plist version="1\.0">[\s\S]*<\/plist>/);
  // dict 标签配平，且 key 数目与值标签数目一致（简单良构检查）
  const opens = (plist.match(/<dict>/g) || []).length;
  const closes = (plist.match(/<\/dict>/g) || []).length;
  assert.equal(opens, closes);
  const keys = [...plist.matchAll(/<key>([^<]+)<\/key>\s*(<[^>]+>)/g)];
  assert.ok(keys.length > 0, 'Info.plist 应至少包含一个键值对');
  const map = new Map(keys.map((m) => [m[1], m[2]]));
  // 必备键：后台 agent（无 Dock 图标）、Retina 高分辨率、屏幕录制用途说明
  assert.equal(map.get('LSUIElement'), '<true/>');
  assert.equal(map.get('NSHighResolutionCapable'), '<true/>');
  const usage = plist.match(/<key>NSScreenCaptureUsageDescription<\/key>\s*<string>([^<]+)<\/string>/);
  assert.ok(usage, '缺 NSScreenCaptureUsageDescription');
  // 必须清楚说明「本地识别、不上传」
  assert.match(usage[1], /on this Mac/);
  assert.match(usage[1], /never uploaded/);
  for (const [code, location, upload] of [
    ['en', /on this Mac/, /never uploaded/],
    ['zh-Hans', /本地/, /不会上传/],
    ['zh-Hant', /本機/, /不會上傳/],
  ]) {
    const dest = code + '.lproj/InfoPlist.strings';
    const source = 'locales/' + dest;
    assert.equal(tauriConf.bundle.resources[source], dest);
    const text = fs.readFileSync(path.join(TAURI_DIR, source), 'utf8');
    assert.match(text, /^"NSScreenCaptureUsageDescription" = "[^"]+";\s*$/);
    assert.match(text, location);
    assert.match(text, upload);
    if (code === 'en') assert.ok(text.includes(usage[1]));
  }
});

test('tauri.conf.json 声明的图标全部存在且格式正确', () => {
  const icons = tauriConf.bundle && tauriConf.bundle.icon;
  assert.ok(Array.isArray(icons) && icons.length > 0, 'bundle.icon 不能为空');
  for (const rel of icons) {
    const p = path.join(TAURI_DIR, rel);
    assert.ok(fs.existsSync(p), `图标缺失: ${rel}`);
    const fd = fs.openSync(p, 'r');
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    if (rel.endsWith('.png')) {
      // PNG magic: 89 50 4E 47 0D 0A 1A 0A
      assert.deepEqual([...head], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${rel} 不是合法 PNG`);
    } else if (rel.endsWith('.icns')) {
      assert.equal(head.subarray(0, 4).toString('ascii'), 'icns', `${rel} 不是合法 ICNS`);
    } else {
      assert.fail(`${rel}: 不支持的图标格式`);
    }
  }
});

test('capabilities 窗口标签与真实窗口一致且权限最小化', () => {
  const cap = JSON.parse(fs.readFileSync(path.join(TAURI_DIR, 'capabilities', 'default.json'), 'utf8'));
  // 真实窗口 = tauri.conf.json 静态窗口 + 源码 WebviewWindowBuilder 动态窗口
  const labels = new Set((tauriConf.app.windows || []).map((w) => w.label));
  const srcDir = path.join(TAURI_DIR, 'src');
  for (const f of fs.readdirSync(srcDir).filter((n) => n.endsWith('.rs'))) {
    const src = fs.readFileSync(path.join(srcDir, f), 'utf8');
    for (const m of src.matchAll(/WebviewWindowBuilder::new\([^,]+,\s*"([^"]+)"/g)) {
      labels.add(m[1]);
    }
  }
  assert.deepEqual([...labels].sort(), ['lens', 'main', 'selector']);
  // capabilities 声明的每个窗口都必须真实存在，且三个窗口都在能力覆盖内
  assert.ok(Array.isArray(cap.windows) && cap.windows.length > 0);
  for (const w of cap.windows) {
    assert.ok(labels.has(w), `capabilities 声明了不存在的窗口: ${w}`);
  }
  for (const w of labels) {
    assert.ok(cap.windows.includes(w), `窗口 ${w} 未被 capabilities 覆盖`);
  }
  // 权限白名单：只允许明确列出的最小集合，拒绝 allow-all / 通配 / 高危域
  const ALLOWED = new Set([
    'core:default',
    'core:event:default',
    'core:window:allow-start-dragging',
    'core:window:allow-set-size',
  ]);
  for (const p of cap.permissions) {
    assert.ok(ALLOWED.has(p), `capabilities 含越权/未审计权限: ${p}`);
    assert.ok(!p.endsWith(':allow-all') && !p.includes('*'), `capabilities 含通配权限: ${p}`);
    assert.ok(!/^(shell|fs|http|dialog|notification|clipboard|global-shortcut|process|os):/.test(p),
      `capabilities 含高危插件域: ${p}`);
  }
});

// ---------- v0.99.0：IPC 契约静态门禁（invoke ↔ generate_handler! ↔ DOM #id） ----------

const tauriMainRs = fs.readFileSync(path.join(TAURI_DIR, 'src', 'main.rs'), 'utf8');
const uiJsFiles = (() => {
  const out = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith('.js')) out.push(p);
    }
  };
  walk(UI);
  return out;
})();
assert.ok(uiJsFiles.length > 0, 'ui/ 下应该有 js 文件');

test('前端每个 invoke(...) 命令都在后端 generate_handler! 注册', () => {
  const block = tauriMainRs.match(/generate_handler!\s*\[([\s\S]*?)\]/);
  assert.ok(block, 'src-tauri/src/main.rs 里找不到 generate_handler! 块');
  const registered = new Set(block[1].split(',').map((s) => s.trim()).filter(Boolean));
  assert.ok(registered.size >= 40, `注册的 IPC 处理器数量异常：${registered.size}`);
  const invoked = new Map(); // cmd -> 首个使用它的文件（报错定位用）
  for (const f of uiJsFiles) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\binvoke\(\s*['"]([A-Za-z_]\w*)['"]/g)) {
      if (!invoked.has(m[1])) invoked.set(m[1], path.relative(ROOT, f));
    }
  }
  assert.ok(invoked.size >= 40, `前端 invoke 命令数量异常：${invoked.size}`);
  for (const [cmd, f] of invoked) {
    assert.ok(registered.has(cmd), `${f}: invoke('${cmd}', ...) 未在 generate_handler! 注册`);
  }
});

test('ui/*.js 的字面 #id 查找都能在加载它的 html 里命中', () => {
  for (const f of htmlFiles) {
    const html = fs.readFileSync(path.join(UI, f), 'utf8');
    const ids = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]));
    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]);
    assert.ok(scripts.length > 0, `${f}: 没有引用任何本地脚本`);
    for (const rel of scripts) {
      const src = fs.readFileSync(path.join(UI, rel), 'utf8');
      // 收集字面选择器参数：$('#x') / querySelector(All)('#x …') / getElementById('x')
      const selectors = [];
      for (const m of src.matchAll(/(?:\$\(|querySelector(?:All)?\()\s*['"]([^'"]+)['"]/g)) {
        selectors.push(m[1]);
      }
      for (const m of src.matchAll(/getElementById\(\s*['"]([^'"]+)['"]/g)) {
        selectors.push(`#${m[1]}`);
      }
      for (const sel of selectors) {
        for (const idm of sel.matchAll(/#([A-Za-z_][\w-]*)/g)) {
          assert.ok(ids.has(idm[1]), `${f} ← ${rel}: #${idm[1]} 不存在（选择器 "${sel}"）`);
        }
      }
    }
  }
});
