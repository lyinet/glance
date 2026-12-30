// Offline only. Multi-round audits load each revision's catalog and i18n.js.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { read, start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');
const locales = ['en', 'zh-CN', 'zh-TW'];
const [, , revision, mode, option] = process.argv;
const rounds = Number(/^--audit([6-9]|10|11)$/.exec(mode)?.[1] ?? 1);
const reverse = rounds === 11 && option === '--reverse';
const self = revision === 'workspace' && rounds > 1 && option === '--self';
const compare = (revision === undefined || /^[a-f0-9]{12}$/.test(revision)) && (option === undefined || reverse) &&
  (rounds > 1 || [undefined, '--compare', '--audit4', '--audit5'].includes(mode));
if ((!self && !compare) || process.argv.length > 5) {
  console.error('Usage / 用法 / 用法  ./scripts/bench-i18n.sh [--compare|--audit4|--audit5|--audit6 [--self]|--audit7 [--self]|--audit8 [--self]|--audit9 [--self]|--audit10 [--self]|--audit11 [--reverse|--self]]');
  process.exit(2);
}
const warmup = rounds > 1 ? 48 : 20;
const current = [read('lib/messages.js'), read('lib/i18n.js')];
const input = self ? '' : fs.readFileSync(0, 'utf8');
const original = rounds === 1 ? [current[0], input]
  : self ? current : input.split('\0');
assert.equal(original.length, 2);
const sources = [original, current];

function load([catalogSource, source]) {
  const context = rounds > 1 ? {} : { GlanceMessages: messages };
  // Keep each module's state separate, but run in the same realm as its inputs.
  // Crossing a VM context for built-ins can dominate short interpolations.
  if (rounds > 1) {
    vm.compileFunction(catalogSource, ['globalThis', 'module'])(context);
    const rows = context.GlanceMessages;
    assert.ok(rows && rows !== messages, 'expected an independent catalog');
    assert.deepEqual(Object.keys(rows), Object.keys(messages));
    for (const key of Object.keys(rows)) assert.deepEqual(rows[key], messages[key], key);
  }
  vm.compileFunction(source, ['globalThis', 'module'])(context);
  return context.GlanceI18n;
}
const catalog = Object.entries(messages).map(([key, row]) => ({
  key, row, names: [...row[0].matchAll(/\{(\w+)\}/g)].map(m => m[1]),
}));
const inherited = Object.create(null);
for (const name of new Set(catalog.flatMap(row => row.names))) {
  Object.defineProperty(inherited, name, { get() { assert.fail('read inherited field ' + name); } });
}

// Alternate numbers with literal user text. A cached first result must fail validation.
function examples(rows, scenario) {
  const items = [];
  const omitOne = scenario === 'partial' || scenario === 'inherited';
  for (let j = 0; j < 8; j++) {
    for (const { key, row, names } of rows) {
      const provided = scenario === 'empty' ? []
        : omitOne ? names.filter(field => field !== names[j % names.length]) : names;
      const args = Object.fromEntries(provided.map((name, i) => [name, j % 2 ? name + ' $& {count} ' + j : j + i]));
      if (scenario === 'inherited') Object.setPrototypeOf(args, inherited);
      const expected = row.map(text => text.replace(/\{(\w+)\}/g,
        (match, name) => Object.hasOwn(args, name) ? args[name] : match));
      items.push({ key, args, expected });
    }
  }
  return items;
}

const reports = new Map();
function measure(versions, round, name, count, run, verify, prepare = () => {}) {
  const samples = [[], []];
  for (let i = -warmup; i < 101; i++) {
    const column = (i + warmup) % locales.length;
    const first = (i + round + Number(reverse)) & 1;
    for (const v of [first, 1 - first]) {
      prepare(versions[v], column, v);
      const begin = process.hrtime.bigint();
      run(versions[v], column, v);
      const ns = Number(process.hrtime.bigint() - begin);
      verify(column, v);
      if (i >= 0) samples[v].push(ns / count);
    }
  }
  if (!reports.has(name)) reports.set(name, []);
  reports.get(name).push(samples.map(list => {
    list.sort((a, b) => a - b);
    return [list[50], list[95]];
  }));
}

function summarize() {
  const pair = list => list.map(n => n.toFixed(2)).join('/');
  for (const [name, runs] of reports) {
    assert.equal(runs.length, rounds);
    const [before, after] = [0, 1].map(v => [0, 1].map(p => {
      const sorted = runs.map(run => run[v][p]).sort((a, b) => a - b);
      const mid = Math.floor(rounds / 2);
      return rounds % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }));
    const lower = [0, 1].map(p => runs.filter(([a, b]) => b[p] < a[p]).length);
    console.log(name, 'p50/p95 ns', pair(before), '->', pair(after), 'p50',
      (before[0] / after[0]).toFixed(2) + 'x', ...(rounds > 1 ? ['lower', lower.join('/')] : []));
  }
}

async function openPages(api) {
  const docs = [];
  const bindings = [];
  const queries = [], indexed = [];
  for (const page of ['index', 'lens', 'selector']) {
    const { document } = await start(page, { ui_lang: 'en', profiles: [], base_url: 'http://localhost' });
    docs.push(document);
    const index = new Map();
    for (const attr of ['textContent', 'title', 'aria-label', 'placeholder', 'alt']) {
      const marker = attr === 'textContent' ? 'data-i18n' : 'data-i18n-' + attr;
      const selector = '[' + marker + ']';
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        const key = attr === 'textContent' ? node.dataset.i18n : node.getAttribute(marker);
        bindings.push({ node, attr, marker, row: messages[key] });
      }
    }
    if (rounds >= 9) {
      // Record the selectors actually issued by this revision. Keep the
      // independent per-marker bindings above as the oracle for both sides.
      api.apply('en', {
        documentElement: document.documentElement,
        querySelectorAll(selector) {
          const nodes = document.querySelectorAll(selector);
          queries.push({ document, selector, nodes });
          index.set(selector, nodes);
          return nodes;
        },
      });
      indexed.push({
        documentElement: document.documentElement,
        querySelectorAll: selector => index.get(selector),
      });
    }
  }
  return { docs, bindings, queries, indexed };
}

async function runRound(round) {
  const pages = [], versions = [];
  const first = (round + Number(reverse)) & 1;
  for (const v of [first, 1 - first]) {
    versions[v] = load(sources[v]);
    pages[v] = await openPages(versions[v]);
  }
  const size = pages[0].bindings.length;
  assert.ok(size > 0);
  assert.equal(size, pages[1].bindings.length);
  if (!round) console.log(revision || 'stdin', '-> workspace |', catalog.length, 'keys |', size,
    'bindings |', (rounds > 1 ? rounds + ' rounds | ' : '') + warmup, '+ 101 pairs',
    ...(rounds === 11 ? ['| queries', pages[0].queries.length, '->', pages[1].queries.length,
      reverse ? 'reverse' : self ? 'self' : 'forward'] : []));
  const cases = ['plain', 'formatted'];
  if (rounds > 1 || mode === '--audit5') cases.push('partial');
  if (rounds >= 7) cases.push('empty');
  if (rounds >= 8) cases.push('inherited');
  for (const name of cases) {
    const formatted = name !== 'plain';
    const partial = name === 'partial';
    const rows = catalog.filter(({ names }) =>
      partial ? new Set(names).size > 1 : Boolean(names.length) === formatted);
    assert.ok(rows.length > 0);
    const items = examples(rows, name);
    const results = new Array(items.length);
    measure(versions, round, name + ' (' + rows.length + ')', results.length, api => {
      let index = 0;
      for (const item of items) {
        results[index++] = formatted ? api.msg(item.key, item.args) : api.msg(item.key);
      }
    }, column => {
      for (let k = 0; k < results.length; k++) assert.equal(results[k], items[k].expected[column]);
    }, (api, column) => api.apply(locales[column]));
  }
  const apply = (api, column, v) => {
    for (const doc of pages[v].docs) api.apply(locales[column], doc);
  };
  const verify = (column, v) => {
    for (const doc of pages[v].docs) assert.equal(doc.documentElement.lang, locales[column]);
    for (const { node, attr, row } of pages[v].bindings) assert.equal(node[attr], row[column]);
  };
  measure(versions, round, 'apply (3 pages)', 1, apply, verify);
  measure(versions, round, 'reapply (3 pages)', 1, apply, verify, apply);
  if (rounds === 1) return;

  // Change live markers after applying the same locale. The cached nodes must
  // pick up new actions even when the document language doesn't change.
  const actions = [
    ['btn-edit', 'textContent', 'edit', 'done'],
    ['btn-pin', 'title', 'pinTip', 'unpinTip'],
    ['report-theme', 'textContent', 'light', 'dark'],
    ['b-pause', 'title', 'pause', 'resume'],
    ['b-pause', 'aria-label', 'pauseLens', 'resumeLens'],
    ['hint-title', 'textContent', 'selectArea', 'selectAgain'],
  ];
  const targets = pages.map(({ bindings }) => actions.map(([id, attr, off, on]) => {
    const binding = bindings.find(b => b.node.id === id && b.attr === attr);
    assert.ok(binding, id + ' ' + attr);
    return { binding, off, on };
  }));
  const active = [false, false];
  measure(versions, round, 'retarget (3 pages)', 1, apply, verify, (api, column, v) => {
    apply(api, column, v);
    active[v] = !active[v];
    for (const { binding, off, on } of targets[v]) {
      const key = active[v] ? on : off;
      if (binding.attr === 'textContent') binding.node.dataset.i18n = key;
      else binding.node.setAttribute(binding.marker, key);
      binding.row = messages[key];
    }
  });
  if (rounds < 8) return;

  // Give English nodes a fresh document identity so that the
  // timed apply includes querying and building the bindings on every pass.
  let fresh;
  const refresh = (api, column) => {
    for (const doc of fresh) api.apply(locales[column], doc);
  };
  measure(versions, round, 'bind (3 pages)', 1, refresh, verify, (api, column, v) => {
    apply(api, 0, v);
    fresh = pages[v].docs.map(doc => Object.create(doc));
  });
  if (rounds < 9) return;

  // Time each revision's queries. Check node identity and order outside the timer.
  const found = new Array(Math.max(...pages.map(page => page.queries.length)));
  measure(versions, round, 'query (3 pages)', 1, (api, column, v) => {
    const queries = pages[v].queries;
    for (let i = 0; i < queries.length; i++) {
      const { document, selector } = queries[i];
      found[i] = document.querySelectorAll(selector);
    }
  }, (column, v) => {
    for (const [i, { nodes }] of pages[v].queries.entries()) {
      assert.equal(found[i].length, nodes.length);
      for (let k = 0; k < nodes.length; k++) assert.equal(found[i][k], nodes[k]);
    }
  });

  // Reuse only the query results. Fresh document identities force a cache
  // miss. This still times reading keys and applying text, not just allocation.
  const prepareIndexed = (api, column, v) => {
    apply(api, 0, v);
    fresh = pages[v].indexed.map(doc => Object.create(doc));
  };
  measure(versions, round, 'indexed bind (3 pages)', 1, refresh, verify, prepareIndexed);
  measure(versions, round, 'second (3 pages)', 1, refresh, verify, (api, column, v) => {
    prepareIndexed(api, column, v);
    const previous = (column + locales.length - 1) % locales.length;
    refresh(api, previous);
    verify(previous, v);
  });
}

async function main() {
  for (let round = 0; round < rounds; round++) await runRound(round);
  summarize();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
