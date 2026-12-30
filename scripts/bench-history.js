// Offline synthetic histories only. --compare runs both revisions in the same
// harness and times filtering separately from the search input handler.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { compileFunction } = require('node:vm');
const { performance } = require('node:perf_hooks');

const BASE = process.argv[2];
const mode = BASE === '--summary' ? process.argv[3] || '--nine' : process.argv[4];
const rounds = { '--nine': 9, '--ten': 10, '--eleven': 11, '--twelve': 12 }[mode] || 1;
const WARMUP = 20, SAMPLES = 101;
const cases = {};

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return [0.5, 0.95].map(p => sorted[Math.ceil(sorted.length * p) - 1]);
}

function format(pair) {
  return pair.map(value => value.toFixed(2)).join('/');
}

function report(label, values) {
  assert.ok(!Object.hasOwn(cases, label));
  cases[label] = values;
  if (rounds === 1) console.log([label, ...values.map(format)].join('\t'));
}

function median(values) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function summarize() {
  const runs = readFileSync(0, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(runs.length, rounds);
  const { labels, cases: first } = runs[0];
  const names = Object.keys(first);
  assert.equal(names.length, { 9: 39, 10: 43, 11: 47, 12: 51 }[rounds]);
  for (const round of runs) {
    assert.deepEqual(round.labels, labels);
    assert.deepEqual(Object.keys(round.cases), names);
  }
  console.log(['µs p50/p95', ...labels, 'B<A ×' + rounds].join('\t'));
  for (const name of names) {
    const values = runs.map(round => round.cases[name]);
    // Compare unrounded percentiles. A and B follow the printed column order.
    const medians = [0, 1].map(v => [0, 1].map(p => median(values.map(pair => pair[v][p]))));
    const wins = [0, 1].map(p => values.filter(([a, b]) => b[p] < a[p]).length);
    console.log([name, ...medians.map(format), wins.join('/')].join('\t'));
  }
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

// Use unique terms with IDs too large to be prefixes of other results.
function fresh(entries, i) {
  const n = Math.floor(entries.length / 2) + i;
  return i % 2
    ? { options: { query: `word-${n}` }, expected: [entries[n]] }
    : { options: { query: `missing-history-${n}` }, expected: [] };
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
  const H = require('../ui/lib/helpers.js');
  for (const size of [1000, 5000, 20000]) {
    const entries = makeEntries(size);
    for (const workload of [mixed, fresh]) {
      const search = H.createHistorySearch(entries);
      const times = [];
      for (let i = -WARMUP; i < SAMPLES; i++) {
        const us = scan(search, workload(entries, i));
        if (i >= 0) times.push(us);
      }
      console.log(`${workload.name}/${size} | p50/p95 ${format(stats(times))} µs`);
    }
  }
}

function pairs(label, run, warmup = WARMUP, samples = SAMPLES) {
  const times = [[], []];
  for (let i = -warmup; i < samples; i++) {
    // Balance which version goes first for both odd and even queries.
    const slot = (i + warmup) % 4;
    for (const v of slot === 1 || slot === 2 ? [1, 0] : [0, 1]) {
      const us = run[v](i);
      if (i >= 0) times[v].push(us);
    }
  }
  report(label, times.map(stats));
  return times;
}

// With 50 hits and 51 misses the median can sit between distributions.
// Report the same samples by parity without timing them a second time.
function changingTerms(label, entries, versions, index) {
  const changing = pairs(label + '/1000', versions.map(create => {
    const search = create(entries);
    return i => scan(search, fresh(entries, index(i)));
  }));
  for (const [parity, kind] of ['miss', 'hit'].entries()) {
    const split = changing.map(times => stats(times.filter((_, i) => index(i) % 2 === parity)));
    report(label + '-' + kind + '/1000', split);
  }
}

// Sum only the six search calls, including the first digit edit. Check
// the identity and order of results between calls, outside the timers.
function sequence(create, entries, steps) {
  const search = create(entries);
  let us = 0;
  for (const step of steps) us += scan(search, step);
  return us;
}

async function fixture(entries, scripts, reuse = true) {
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
          assert.equal(item.firstElementChild === original.get(item.entryKey), reuse);
          assert.equal(item.firstElementChild.tabIndex, index === 0 ? 0 : -1);
        });
      }
      return us;
    },
  };
}

// Compile both copies the same way, including when timing the same revision.
function load([source, main]) {
  assert.ok(source && main);
  const scope = { GlanceI18n: require('../ui/lib/i18n.js') };
  compileFunction(source, ['globalThis', 'module'])(scope, undefined);
  const h = scope.GlanceHelpers;
  return {
    create: h.createHistorySearch || (entries => opts => h.filterHistory(entries, opts)),
    page: rows => fixture(rows, { 'lib/helpers.js': source, 'main.js': main }, !!h.createHistorySearch),
  };
}

async function compare() {
  const current = ['../ui/lib/helpers.js', '../ui/main.js'].map(file => readFileSync(require.resolve(file), 'utf8'));
  const inputs = [BASE === '--self' ? current : readFileSync(0, 'utf8').split('\0'), current];
  const labels = [BASE === '--self' ? 'current-A' : BASE, 'current'];
  if (process.argv[3] === 'reverse') {
    inputs.reverse();
    labels.reverse();
  }
  const builds = inputs.map(load);
  const versions = builds.map(build => build.create);
  if (rounds === 1) console.log(['µs p50/p95', ...labels].join('\t'));
  for (const size of [1000, 5000, 20000]) {
    const entries = makeEntries(size);
    pairs('mixed/' + size, versions.map(create => {
      const search = create(entries);
      return i => scan(search, mixed(entries, i));
    }));
  }
  const entries = makeEntries(1000);
  // No exact repeats, but successive IDs can share all but the last digit.
  changingTerms('new', entries, versions, i => i);
  // Include creation of per-snapshot search state in every first query.
  pairs('first/1000', versions.map(create => i => scan(opts => create(entries)(opts), mixed(entries, i))));
  for (const edit of ['refine', 'backspace']) {
    pairs(edit + '/1000', versions.map(create => {
      const search = create(entries);
      return i => {
        const prefix = 'word-' + (1 + (i + WARMUP) % 9);
        const query = edit === 'refine' ? prefix + '0' : prefix;
        const expected = entries.filter(row => row.source.includes(query));
        assert.equal(search({ query: prefix }).length, 111);
        if (edit === 'backspace') assert.equal(search({ query: prefix + '0' }).length, 11);
        return scan(search, { options: { query }, expected });
      };
    }));
  }

  const long = makeEntries(200);
  for (const [i, row] of long.entries()) {
    row.source = 'text '.repeat(817) + `end-${i}`;
    row.result = '简体與繁體'.repeat(270) + `譯文-${i}`;
  }
  // ASCII and Han searches can have very different costs. Don't mix the
  // two distributions into a single median.
  for (const [field, prefix] of [['source', 'end-'], ['result', '譯文-']]) {
    for (const cold of [true, false]) {
      pairs((cold ? 'first-' : 'new-') + field + '/200', versions.map(create => {
        const search = cold ? opts => create(long)(opts) : create(long);
        return i => {
          const n = 120 + i;
          return scan(search, { options: { query: prefix + n }, expected: [long[n]] });
        };
      }), 5, 31);
    }
  }

  // The numbered terms above have rare endings. Also time ordinary words
  // whose final letter occurs throughout the passage, before the real hit.
  const words = [
    'archive', 'bicycle', 'candle', 'delicate', 'exercise', 'feature', 'glove', 'house', 'image',
    'jungle', 'kettle', 'language', 'minute', 'notice', 'orange', 'package', 'queue', 'recipe',
    'schedule', 'table', 'unique', 'village', 'whale', 'example', 'yellowstone', 'zone', 'bridge',
    'centre', 'device', 'engine', 'frame', 'guide', 'handle', 'invite', 'judge', 'knee',
  ];
  const prose = makeEntries(200);
  const passage = 'We keep the daily notes in the library and read them before lunch. '.repeat(60);
  for (const [i, row] of prose.entries()) row.source = passage + (words[i] || '');
  const warmup = 5;
  pairs('new-prose/200', versions.map(create => {
    const search = create(prose);
    return i => scan(search, { options: { query: words[i + warmup] }, expected: [prose[i + warmup]] });
  }), warmup, words.length - warmup);

  // Full input sequence: narrow twice, backspace, then clear. Report the
  // sum of five handlers per sample, excluding the checks between keystrokes.
  for (const recent of [false, true]) {
    const visible = makeEntries(200).sort((a, b) => b.pinned - a.pinned);
    const now = Math.floor(Date.now() / 1000);
    if (recent) visible.forEach((row, i) => { row.ts = now - 60 * i; });
    const before = await builds[0].page(visible);
    const after = await builds[1].page(visible);
    const steps = ['word-1', 'word-12', 'word-123', 'word-12', ''].map(query => ({
      query, expected: visible.filter(row => row.source.includes(query)),
    }));
    pairs(recent ? 'recent×5/200' : 'input×5/200', [before, after].map(v => () => v.inputCycle(steps)), 5, 31);
  }

  // No numeric suffixes. Also charge both queries to the same sample when
  // switching scripts, so deferring the first lowercase pass stays visible.
  const terms = [
    '书签', '地圖', 'お茶', '空港', '音乐', '電車', 'かばん', '森林', '图书馆',
    '檔案', 'けしき', '散步', '车票', '雲端', 'つくえ', '写真', '翻译', '筆記',
    'カメラ', '道路', '简体', '繁體', 'てがみ', '公園', '字典', '檢索', 'さくら',
    '海岸', '历史', '時刻表', 'ラジオ', '自然', '灯光', '語言', 'たまご', '山頂',
  ];
  assert.equal(terms.length, words.length);
  const bilingual = makeEntries(200);
  const translation = '午餐前，我们会在阅览室里读一遍当天的记录。'.repeat(60);
  for (const [i, row] of bilingual.entries()) {
    row.source = passage + (words[i] || '');
    row.result = translation + (terms[i] || '');
  }
  // A common acronym in each translation forces a second search to visit
  // fields a plain English query might have skipped. Keep prior cases intact.
  const withAcronym = bilingual.map(row => ({ ...row, result: row.result + ' PDF' }));
  for (const label of ['first-cjk', 'new-cjk', 'cjk-en×2', 'first-en', 'new-en', 'en-pdf×2']) {
    const english = label === 'first-en' || label === 'new-en' || label === 'en-pdf×2';
    const rows = english ? withAcronym : bilingual;
    const queries = english ? words : terms;
    pairs(label + '/200', versions.map(create => {
      const shared = label.startsWith('new-') ? create(rows) : null;
      return i => {
        const n = i + warmup;
        const expected = [rows[n]];
        let search;
        const start = shared || (opts => {
          search = create(rows);
          return search(opts);
        });
        const first = scan(start, { options: { query: queries[n] }, expected });
        if (label === 'cjk-en×2') return first + scan(search, { options: { query: words[n] }, expected });
        if (label === 'en-pdf×2') return first + scan(search, { options: { query: 'pdf' }, expected: rows });
        return first;
      };
    }), warmup, queries.length - warmup);
  }

  // Change more than the final digit. Adjacent queries of either parity
  // cannot share the same tens prefix within the four most recent scans.
  changingTerms('jump', entries, versions, i => ((i + WARMUP) * 37) % 500);

  // Edit a letter after a space, with either eight or all rows sharing
  // the prefix. Cycle through more terms than the exact-result cache holds.
  for (const count of [8, 200]) {
    const gates = makeEntries(200);
    const letters = 'ABCDEFGH';
    for (let i = 0; i < count; i++) gates[i].source = 'Gate ' + letters[i % letters.length];
    const steps = Array.from(letters, letter => ({
      options: { query: 'gate ' + letter },
      expected: gates.filter(row => row.source === 'Gate ' + letter),
    }));
    const label = count === 8 ? 'sparse' : 'broad';
    pairs(label + '-prefix/200', versions.map(create => {
      const search = create(gates);
      return i => scan(search, steps[(i + warmup) % steps.length]);
    }), warmup, 31);
    // The loop above warms up the prefix. Isolate the first replacement
    // on a fresh snapshot, including the cost of rejecting a broad prefix.
    pairs(label + '-edit/200', versions.map(create => i => {
      const search = create(gates);
      const first = (i + warmup) % steps.length;
      scan(search, steps[first]);
      return scan(search, steps[(first + 1) % steps.length]);
    }), warmup, 31);
  }

  // Two rows share "Shelf 0". The wider "Shelf " prefix either fits
  // or crosses the 25-row budget at the very end of the snapshot.
  for (const count of [6, 26]) {
    const shelves = makeEntries(200);
    const steps = ['00', '01', '10', '11', '20', '21'].map((id, i) => {
      const query = 'Shelf ' + id;
      shelves[i].source = query;
      return { options: { query }, expected: [shelves[i]] };
    });
    const extra = count - steps.length;
    for (let i = shelves.length - extra; i < shelves.length; i++) shelves[i].source = 'Shelf 99';
    const label = count === 6 ? 'sparse' : 'overflow';
    const stages = [['first', 2], ['next', 4]];
    if (rounds > 1) stages.push(['edit', 1]);
    for (const [stage, end] of stages) {
      pairs(label + '-tens-' + stage + '/200', versions.map(create => () => {
        const search = create(shelves);
        for (let j = 0; j < end; j++) scan(search, steps[j]);
        return scan(search, steps[end]);
      }), warmup, 31);
    }
    if (rounds > 1) pairs(label + '-tens-sequence/200', versions.map(create =>
      () => sequence(create, shelves, steps)), warmup, 31);
  }
  if (rounds > 1) {
    for (const [field, prefix] of [['source', 'end-'], ['result', '譯文-']]) {
      pairs(field + '-sequence/200', versions.map(create => i => {
        const first = 108 + ((i + warmup) % 9) * 10;
        const steps = Array.from({ length: 6 }, (_, j) => ({
          options: { query: prefix + (first + j) }, expected: [long[first + j]],
        }));
        return sequence(create, long, steps);
      }), warmup, 31);
    }
  }
  if (rounds >= 10) {
    // Include the first search in a short burst of unrelated IDs.
    pairs('jump-sequence/1000', versions.map(create => i => {
      const steps = Array.from({ length: 6 }, (_, j) => fresh(entries, ((i + warmup + j) * 37) % 500));
      return sequence(create, entries, steps);
    }), warmup, 31);
    // The same jumps in either language. Also force many false positives
    // for a digit probe by putting every two-digit ending in every source.
    const digits = Array.from({ length: 100 }, (_, n) => String(n).padStart(2, '0')).join(' ');
    const dense = long.map((row, i) => ({ ...row, source: digits.repeat(10) + ' END-' + i }));
    for (const [label, rows, prefix] of [
      ['source-jump', long, 'end-'], ['result-jump', long, '譯文-'], ['dense-digits', dense, 'end-'],
    ]) {
      pairs(label + '/200', versions.map(create => {
        const search = create(rows);
        return i => {
          const n = 100 + ((i + warmup) * 37) % 100;
          return scan(search, { options: { query: prefix + n }, expected: [rows[n]] });
        };
      }), warmup, 31);
    }
  }
  if (rounds >= 11) {
    // Measure the first jump separately and charge the first search to
    // the pair as well. Both have the same hit/miss mix as jump-sequence.
    for (const label of ['jump-edit', 'jump-pair']) {
      pairs(label + '/1000', versions.map(create => i => {
        const steps = [0, 1].map(j => fresh(entries, ((i + warmup + j) * 37) % 500));
        if (label === 'jump-pair') return sequence(create, entries, steps);
        const search = create(entries);
        scan(search, steps[0]);
        return scan(search, steps[1]);
      }), warmup, 31);
    }
    // Vary the field carrying the ID. A date or a counter in another
    // field supplies independent digits that cannot complete the match.
    const fields = ['source', 'result', 'app'];
    const varied = makeEntries(200).map((row, i) => ({
      ...row, source: 'Notes from 2026-12-' + (1 + i % 31),
      result: '筆記 ' + (i % 10), app: 'Reader 3',
      [fields[i % 3]]: 'İD-' + (100 + i),
    }));
    const steps = varied.map((row, i) => ({
      options: { query: 'İd-' + (100 + i) }, expected: [row],
    }));
    for (const length of [2, 6]) {
      pairs('varied×' + length + '/200', versions.map(create => i => {
        const burst = Array.from({ length }, (_, j) => steps[((i + warmup + j) * 37) % steps.length]);
        return sequence(create, varied, burst);
      }), warmup, 31);
    }
  }
  if (rounds === 12) {
    // Repeat a cached query with zero, one, scattered or all rows matching.
    // The original backspace case also includes the intervening refinement.
    const rows = makeEntries(1000);
    rows.forEach((row, i) => { row.app = 'Reader ' + (i % 10); });
    for (const [query, hits] of [['absent', 0], ['word-999', 1], ['reader 3', 100], ['reader', 1000]]) {
      const expected = rows.filter(row => [row.source, row.result, row.app]
        .some(field => field.toLowerCase().includes(query)));
      assert.equal(expected.length, hits);
      const step = { options: { query }, expected };
      pairs('repeat-' + hits + '/1000', versions.map(create => {
        const search = create(rows);
        scan(search, step);
        return () => scan(search, step);
      }));
    }
  }
  if (rounds > 1) console.log(JSON.stringify({ labels, cases }));
}

if (BASE === '--summary') summarize();
else if (BASE) compare().catch(error => { console.error(error.message); process.exitCode = 1; });
else standalone();
