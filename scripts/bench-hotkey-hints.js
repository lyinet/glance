// Synthetic registered shortcuts. Both revisions share the HTML, messages and DOM harness.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start, flush } = require('../tests/ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const [dir, revision] = process.argv.slice(2);
if (!revision) throw new Error('./scripts/bench-hotkeys.sh --hints [REV]');
const previous = {
  'main.js': fs.readFileSync(dir + '/main.js', 'utf8'),
  'lib/helpers.js': fs.readFileSync(dir + '/helpers.js', 'utf8'),
};
const clock = process.hrtime.bigint;
const warmup = 5, pairs = 31, batch = 9;
const config = (hotkey_capture, hotkey_clipboard, hotkey_lens) => ({ hotkey_capture, hotkey_clipboard, hotkey_lens });
const defaults = config(...[1, 2, 3].map(n => 'CommandOrControl+Shift+' + n));
const cases = [
  ['refresh / 刷新 / 重新整理', defaults],
  ['edit / 改一栏 / 改一欄', defaults, { ...defaults, hotkey_clipboard: 'CommandOrControl+Shift+7' }],
  ['replace / 改三栏 / 改三欄', defaults, config('Control+Alt+A', 'Alt+Shift+F8', 'CommandOrControl+Shift+S')],
  ['resize / 增减键帽 / 增減鍵帽', defaults, config('F9', 'Alt+Up', 'Control+Alt+Shift+Numpad2')],
  ['clear / 清空恢复 / 清空還原', defaults, config('', '', '')],
];

// Instrument only startup and the untimed correctness check.
function countKeycaps(document) {
  let created = 0;
  const create = document.createElement;
  document.createElement = tag => {
    if (tag === 'kbd') created++;
    return create(tag);
  };
  return () => {
    document.createElement = create;
    return created;
  };
}

async function open(ui_lang, scripts) {
  let load;
  const pending = new Promise(resolve => { load = resolve; });
  const state = { ...defaults, ui_lang, base_url: 'http://localhost:1234', model: 'demo' };
  const { id, window, document } = await start('index', state, { get_config: () => pending }, undefined, scripts);
  const finish = countKeycaps(document);
  load(state);
  await flush();
  const initial = finish();
  assert.equal(window.GlanceI18n.locale, ui_lang);
  // Avoid the harness's linear scan of HTML nodes on every ID lookup.
  const ids = new Map(document.querySelectorAll('[id]').map(node => ['#' + node.id, node]));
  document.querySelector = selector => ids.get(selector);
  const rows = ['onb-hotkey', 'empty-capture', 'onb-clipboard-keys', 'empty-clipboard', 'empty-lens'].map(id);
  assert.deepEqual(rows.map(row => row.textContent), ['⌘⇧1', '⌘⇧1', '⌘⇧2', '⌘⇧2', '⌘⇧3']);
  const toggles = ['onb-capture-keys', 'onb-capture-menu', 'empty-select', 'empty-menu',
    'onb-clipboard-shortcut', 'onb-clipboard-menu'].map(id);
  const lens = id('btn-lens'), speech = id('btn-speak-translation');
  const snapshot = () => [
    rows.map(row => [row.hidden, ...row.children.map(cap => [cap.tagName, cap.textContent])]),
    toggles.map(node => node.hidden), lens.title, speech.title, speech['aria-keyshortcuts'],
  ];
  return { render: window.renderHotkeys, snapshot, document, initial };
}

// Count a complete cycle after warming both transitions, outside the timed loop.
function probe({ render, document, snapshot }, inputs) {
  for (let i = 0; i < warmup; i++) inputs.forEach(input => render(input));
  const finish = countKeycaps(document);
  const states = inputs.map(input => { render(input); return snapshot(); });
  return { states, caps: finish() / inputs.length };
}

function summary(times) {
  times.sort((a, b) => a - b);
  const p = q => times[Math.ceil(q * pairs) - 1].toFixed(2);
  return p(0.5) + '/' + p(0.95);
}

function measure(pages, language, [name, ...inputs]) {
  const [a, b] = pages.map(page => probe(page, inputs));
  assert.deepEqual(b.states, a.states, name);
  const times = [[], []];
  // Odd batches alternate the final visible state, including across batch boundaries.
  for (let pair = 0; pair < warmup + pairs; pair++) {
    for (const i of [pair % 2, 1 - pair % 2]) {
      const { render, snapshot } = pages[i];
      const begin = clock();
      for (let j = 0; j < batch; j++) render(inputs[(pair + j) % inputs.length]);
      const us = Number(clock() - begin) / batch / 1000;
      if (pair >= warmup) times[i].push(us);
      assert.deepEqual(snapshot(), a.states[pair % inputs.length], name);
    }
  }
  console.log(language, name, ...times.map(summary), a.caps + '→' + b.caps);
}

async function run() {
  console.log('µs/op · p50/p95 · A', revision, '· B worktree / 工作区 / 工作區 · warm / 预热后 / 暖身後 +<kbd>/op');
  for (const language of locales) {
    const pages = [await open(language, previous), await open(language)];
    assert.deepEqual(pages[1].snapshot(), pages[0].snapshot(), language);
    console.log(language, 'startup / 启动 / 啟動 +<kbd>', pages.map(page => page.initial).join('→'));
    for (const scenario of cases) measure(pages, language, scenario);
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
