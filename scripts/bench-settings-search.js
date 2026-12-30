#!/usr/bin/env node
// Offline, synthetic. The optional comparison runs both revisions in one process.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const indexSettings = require('../ui/lib/settings-search.js');
const messages = require('../ui/lib/messages.js');
const { start } = require('../tests/ui-harness.js');

const [, , mode, revision] = process.argv;
const rounds = new Map([
  ['--six', 6], ['--seven', 7], ['--eight', 8], ['--nine', 9], ['--ten', 10], ['--eleven', 11],
  ['--twelve', 12],
]).get(mode) ?? 1;
const repeated = rounds > 1;
const extended = repeated || mode === '--five';
const self = rounds >= 7 && revision === '--self';
const compare = self || ((extended || mode === '--compare') && /^[a-f0-9]{12}$/.test(revision));
const withFresh = rounds >= 10;
const reversed = withFresh && !self && process.argv[4] === '--reverse';
if (process.argv.length !== (compare ? (reversed ? 5 : 4) : 2)) {
  console.error('Usage / 用法 / 用法  ./scripts/bench-settings-search.sh [--compare|--five|--six|--seven [--self]|--eight [--self]|--nine [--self]|--ten [--self|--reverse]|--eleven [--self|--reverse]|--twelve [--self|--reverse]]');
  process.exit(2);
}

const cases = [
  ['  ＯＣＲ ', 'ocr'], ['TRANSLATION 目標', 'target'], ['deepseek', 'siliconflow'],
  ['快捷键', 'hotkeys'], ['自動複製', 'autoCopy'], ['launch', 'autoStart'],
  ['github', 'softwareUpdates'], ['screen recording', 'diagnostics'],
  ['history limit', 'historyLimit'], ['重設', 'settingsReset'],
  ['translation Japanese', 'ocr', 'target'], ['nonexistent-setting'], [''],
];
const prefixes = text => Array.from(text, (_, i) => text.slice(0, i + 1));
const edits = [
  ...prefixes('translation 目標'), 'translation 目', 'translation ', 'translation Japanese', '',
  ...prefixes('自動複製'), '自動', '',
];
const characters = ['a', 'q', 'Z', 't', '自', '動', '译', '譯', '键', '鍵', '！', ''];
const corrections = [
  'a', 'au', 'aut', 'auto', 'auto c', 'auto co', 'auto cop', 'auto copy', 'auto cop', 'auto',
  'copy auto', 'ＣＯＰＹ　auto', '自', '自動', '自动', '自动复制', '自動複製', '自動複製x',
  '自動複製', 'ocr', 'ＯＣＲ', '快捷键', '快速鍵', '   ', '',
];

function previousScripts() {
  const [main, search] = fs.readFileSync(0, 'utf8').split('\0');
  assert.ok(main && search);
  return { 'main.js': main, 'lib/settings-search.js': search };
}

async function prepare(scripts) {
  const page = await start('index', { ui_lang: 'en', profiles: [] }, {}, undefined, scripts);
  await page.id('btn-settings').click();
  const { document, id } = page;
  if (compare) {
    // The harness scans the entire page per ID lookup. Give both versions
    // constant-time lookup of static search controls before starting the timer.
    const lookup = document.querySelector.bind(document);
    const controls = new Map(['#settings-sync', '#settings-clear', '#settings-results'].map(s => [s, lookup(s)]));
    document.querySelector = s => controls.get(s) ?? lookup(s);
  }
  const rows = document.querySelectorAll('[data-setting]');
  const headings = document.querySelectorAll('[data-setting-heading]');
  if (withFresh) {
    // A real selector engine need not scan the mock's entire flat node list.
    const all = document.querySelectorAll.bind(document);
    document.querySelectorAll = selector => selector === '[data-setting]' ? rows
      : selector === '[data-setting-heading]' ? headings : all(selector);
  }
  const input = id('settings-search');
  const results = id('settings-results');
  const clear = id('settings-clear');
  const view = id('view-settings');
  // In compare mode both implementations run in identical VM contexts.
  const index = compare ? page.window.indexSettings : indexSettings;
  const rebuild = query => index(rows, messages)(query);
  const reuse = index(rows, messages);
  const ui = query => { input.value = query; input.oninput(); };
  // Reset only the page's lazy filter. Restore visibility before discarding it.
  const discard = withFresh && vm.runInContext('() => { searchSettings = undefined; }', page.window);
  function reset() {
    ui('');
    discard();
  }
  function check(query, result, expected) {
    const actual = result ? result.map(hit => hit.row) : rows.filter(row => !row.hidden);
    assert.equal(actual.length, expected.length, query);
    for (let j = 0; j < actual.length; j++) assert.ok(actual[j] === rows[expected[j]], query);
    if (result) return;
    const groups = new Set(actual.map(row => row.getAttribute('data-setting').split(' ')[0]));
    for (const heading of headings) {
      assert.equal(heading.hidden, !groups.has(heading.getAttribute('data-setting-heading')), query);
    }
    assert.equal(clear.hidden, !query);
    assert.equal(view.classList.contains('searching'), !!query.trim());
    assert.equal(view.scrollTop, 0);
    assert.equal(results.textContent, !query.trim() ? '' : actual.length
      ? messages.settingsMatches[0].replace('{count}', actual.length) : messages.settingsNoResults[0]);
  }
  return { rows, rebuild, reuse, ui, view, check, reset };
}

const reports = new Map();
function measure(versions, queries, jobs, flip, fresh) {
  const pairs = jobs.map(([name, method]) => ({
    name, runs: versions.map(version => ({
      run: version[method], reset: version.reset, check: version.check,
      view: method === 'ui' && version.view, samples: [],
    })),
  }));
  const order = pairs.flatMap(pair => pair.runs);
  if (flip) order.reverse();
  const reverse = order.slice().reverse();
  // Warm short sequences by query count to reduce JIT effects during timing.
  const rebuild = jobs.some(([, method]) => method === 'rebuild');
  const warmups = repeated && !rebuild && !fresh ? Math.ceil(4096 / queries.length) : 10;
  for (let round = -warmups; round < 51; round++) {
    for (const job of round % 2 ? reverse : order) {
      if (round < -10) {
        for (const [query] of queries) job.run(query);
        continue;
      }
      if (fresh === 'sequence') job.reset();
      let elapsed = 0;
      for (const [query, expected] of queries) {
        if (fresh === 'input') job.reset();
        if (job.view) job.view.scrollTop = 100;
        const start = performance.now();
        const result = job.run(query);
        elapsed += performance.now() - start;
        job.check(query, result, expected);
      }
      if (round >= 0) job.samples.push(1000 * elapsed / queries.length);
    }
  }
  if (!repeated) console.log(`µs/query · 每次查询 · 每次查詢 | ${versions[0].rows.length} × ${queries.length} · 51 | p50 / p95`);
  for (const { name, runs } of pairs) {
    const times = runs.map(({ samples }) => {
      samples.sort((a, b) => a - b);
      return [samples[25], samples[48]];
    });
    if (repeated) {
      if (!reports.has(name)) reports.set(name, []);
      reports.get(name).push(times);
    } else console.log(name, times.map(format).join(' → '));
  }
}

function format(pair) {
  return pair.map(time => time.toFixed(2)).join(' / ');
}

function summarize() {
  console.log(`${rounds} × 51 | µs/query · 每次查询 · 每次查詢 | median p50 / p95 · 中位数 · 中位數 | faster · 下降轮数 · 下降輪數`);
  for (const [name, samples] of reports) {
    assert.equal(samples.length, rounds);
    const times = [0, 1].map(version => [0, 1].map(p => {
      const sorted = samples.map(pair => pair[version][p]).sort((a, b) => a - b);
      const mid = Math.floor(rounds / 2);
      return rounds % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }));
    const faster = [0, 1].map(p => samples.filter(([a, b]) => b[p] < a[p]).length);
    console.log(name, times.map(format).join(' → '), '|', faster.join(' / '));
  }
}

async function benchmark(baseline, flip) {
  const versions = [];
  if (compare && !flip) versions.push(await prepare(baseline));
  versions.push(await prepare());
  if (flip) versions.unshift(await prepare(baseline));
  const { rows, rebuild } = versions[0];
  const mixed = cases.map(([query, ...keys]) => {
    const matches = rows.filter(row => !query ||
      keys.some(key => row.getAttribute('data-setting').split(' ').includes(key)));
    assert.equal(matches.length, query ? keys.length : rows.length, query);
    return [query, matches.map(row => rows.indexOf(row))];
  });
  // Isolate the allocation-heavy rebuild from reuse in the extended comparisons.
  const build = ['Rebuild / 重建 / 重建', 'rebuild'];
  if (extended) measure(versions, mixed, [build], flip);
  measure(versions, mixed, [
    ...(extended ? [] : [build]),
    ['Reuse / 复用 / 重用', 'reuse'],
    ['UI mock / 模拟界面 / 模擬介面', 'ui'],
  ], flip);
  if (compare) {
    // Use a fresh baseline index per edit as an oracle independent of prefix reuse.
    const expected = queries => queries.map(query => [query, rebuild(query).map(hit => rows.indexOf(hit.row))]);
    const typing = expected(edits);
    measure(versions, typing, [
      ['Reuse edits / 连续输入复用 / 連續輸入重用', 'reuse'],
      ['UI edits / 连续输入界面 / 連續輸入介面', 'ui'],
    ], flip);
    if (repeated) measure(versions, expected(characters), [
      ['Reuse characters / 单字复用 / 單字重用', 'reuse'],
      ['UI characters / 单字界面 / 單字介面', 'ui'],
    ], flip);
    if (extended) measure(versions, expected(corrections), [
      ['Reuse corrections / 改写复用 / 改寫重用', 'reuse'],
      ['UI corrections / 改写界面 / 改寫介面', 'ui'],
    ], flip);
    if (withFresh) {
      measure(versions, expected(['t', '译', '譯']), [
        ['First input / 首次输入 / 首次輸入', 'ui'],
      ], flip, 'input');
      measure(versions, typing, [
        ['Fresh edits / 从首次输入起 / 從首次輸入起', 'ui'],
      ], flip, 'sequence');
    }
  }
}

async function run() {
  const baseline = compare && !self ? previousScripts() : undefined;
  if (compare) console.log(self ? 'Worktree / 工作区 / 工作區' : revision, '→ Worktree / 工作区 / 工作區');
  if (reversed) console.log('Worktree first / 工作区先测 / 工作區先測');
  // Alternate setup and first timed version, keeping baseline on the left.
  for (let i = 0; i < rounds; i++) await benchmark(baseline, (i % 2 === 1) !== reversed);
  if (repeated) summarize();
}

run().catch(error => { console.error(error); process.exitCode = 1; });
