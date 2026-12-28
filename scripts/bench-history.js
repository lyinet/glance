// Offline synthetic histories only. --compare runs both revisions in the same
// harness and times filtering separately from the search input handler.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { compileFunction } = require('node:vm');
const { performance } = require('node:perf_hooks');
const H = require('../ui/lib/helpers.js');

const BASE = process.argv[2];
const WARMUP = 20, SAMPLES = 101;

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return [0.5, 0.95].map(p => sorted[Math.ceil(sorted.length * p) - 1].toFixed(2)).join('/');
}

function makeEntries(size) {
  return Array.from({ length: size }, (_, i) => ({
    id: String(size - i),
    source: `word-${i} example sentence`,
    result: `meaning-${i} 释义`,
    mode: i % 4 === 0 ? 'dict' : 'translate',
    app: i % 2 ? 'Safari' : 'Books',
    pinned: i % 29 === 0,
    ts: i + 1,
  }));
}

// Keep the original hit/miss workload. Verify the complete ordered subset
// after timing, including object identity (selection uses the original rows).
function mixed(entries, i) {
  const index = Math.floor(entries.length / 2);
  const filter = i % 3 === 0 ? 'dict' : 'all';
  const query = i % 2 ? `word-${index}` : 'missing-history-term';
  const hit = i % 2 && (filter === 'all' || index % 4 === 0);
  return { options: { query, filter }, expected: hit ? [entries[index]] : [] };
}

function scan(search, { options, expected }) {
  const start = performance.now();
  const rows = search(options);
  const us = (performance.now() - start) * 1000;
  assert.equal(rows.length, expected.length);
  rows.forEach((row, index) => assert.equal(row, expected[index]));
  return us;
}

function standalone() {
  for (const size of [1000, 5000, 20000]) {
    const entries = makeEntries(size);
    const search = H.createHistorySearch(entries);
    const times = [];
    for (let i = -WARMUP; i < SAMPLES; i++) {
      const us = scan(search, mixed(entries, i));
      if (i >= 0) times.push(us);
    }
    console.log(`${String(size).padStart(5)} records | search p50/p95 ${stats(times)} µs`);
  }
}

function pairs(label, run, warmup = WARMUP, samples = SAMPLES) {
  const times = [[], []];
  for (let i = -warmup; i < samples; i++) {
    for (const v of i % 2 ? [1, 0] : [0, 1]) {
      const us = run[v](i);
      if (i >= 0) times[v].push(us);
    }
  }
  console.log([label, ...times.map(stats)].join('\t'));
}

async function fixture(entries, scripts) {
  const { start } = require('../tests/ui-harness.js');
  let reads = 0;
  const page = await start('index', {}, {
    lexicon_list: () => [],
    history_list: () => ({ revision: ++reads, entries }),
  }, undefined, scripts);
  await page.emit('open-lexicon');
  await page.id('tab-history').click();
  const input = page.id('lex-search'), list = page.id('lex-list');
  input.focus();
  const original = new Map(list.children.map(item => [item.entryKey, item.firstElementChild]));
  assert.equal(original.size, entries.length);
  return {
    inputCycle(steps) {
      let us = 0;
      for (const { query, expected } of steps) {
        input.value = query;
        const start = performance.now();
        input.oninput();
        us += (performance.now() - start) * 1000;
        assert.equal(reads, 1);
        assert.ok(page.document.activeElement === input);
        assert.equal(list.children.length, expected.length);
        list.children.forEach((item, index) => {
          assert.equal(item.entryKey, expected[index].id);
          assert.equal(item.entryIndex, index);
          assert.equal(item.firstElementChild === original.get(item.entryKey), !scripts);
          assert.equal(item.firstElementChild.tabIndex, index === 0 ? 0 : -1);
        });
      }
      return us;
    },
  };
}

async function compare() {
  const [source, main] = readFileSync(0, 'utf8').split('\0');
  assert.ok(source && main);
  // Both helpers run in the standalone Node realm. Only the input handlers
  // need the harness's isolated browser contexts.
  const scope = { GlanceI18n: require('../ui/lib/i18n.js') };
  compileFunction(source, ['globalThis', 'module'])(scope, undefined);
  const versions = [
    entries => opts => scope.GlanceHelpers.filterHistory(entries, opts),
    H.createHistorySearch,
  ];
  console.log(`µs p50/p95\t${BASE}\tcurrent`);
  for (const size of [1000, 5000, 20000]) {
    const entries = makeEntries(size);
    pairs('mixed/' + size, versions.map(create => {
      const search = create(entries);
      return i => scan(search, mixed(entries, i));
    }));
  }
  const entries = makeEntries(1000);
  // Include creation of per-snapshot search state in every first query.
  pairs('first/1000', versions.map(create => i => scan(opts => create(entries)(opts), mixed(entries, i))));
  const options = { query: 'word-50' };
  const expected = entries.slice(50, 51).concat(entries.slice(500, 510));
  pairs('refine/1000', versions.map(create => {
    const search = create(entries);
    return () => {
      assert.equal(search({ query: 'word-5' }).length, 111);
      return scan(search, { options, expected });
    };
  }));

  const visible = makeEntries(200).sort((a, b) => b.pinned - a.pinned);
  const before = await fixture(visible, { 'lib/helpers.js': source, 'main.js': main });
  const current = await fixture(visible);
  // Full input sequence: narrow twice, backspace, then clear. Report the
  // sum of five handlers per sample, excluding the checks between keystrokes.
  const steps = ['word-1', 'word-12', 'word-123', 'word-12', ''].map(query => ({
    query, expected: visible.filter(row => row.source.includes(query)),
  }));
  pairs('input×5/200', [before, current].map(v => () => v.inputCycle(steps)), 5, 31);
}

if (BASE) compare().catch(error => { console.error(error.message); process.exitCode = 1; });
else standalone();
