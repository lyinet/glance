// Offline only. Both implementations use the current catalog and the same HTML.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { read, start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');
const locales = ['en', 'zh-CN', 'zh-TW'];

function load(source) {
  const context = { GlanceMessages: messages };
  // Keep each module's state separate, but run in the same realm as its inputs.
  // Crossing a VM context for built-ins can dominate short interpolations.
  vm.compileFunction(source, ['globalThis', 'module'])(context);
  return context.GlanceI18n;
}
const versions = [load(fs.readFileSync(0, 'utf8')), load(read('lib/i18n.js'))];
const catalog = Object.entries(messages).map(([key, row]) => ({
  key, row, names: [...row[0].matchAll(/\{(\w+)\}/g)].map(m => m[1]),
}));

// Alternate numbers with literal user text. A cached first result must fail validation.
function examples(rows, partial) {
  const items = [];
  for (let j = 0; j < 8; j++) {
    for (const { key, row, names } of rows) {
      const provided = partial ? names.filter(name => name !== names[j % names.length]) : names;
      const args = Object.fromEntries(provided.map((name, i) => [name, j % 2 ? name + ' $& {count} ' + j : j + i]));
      const expected = row.map(text => text.replace(/\{(\w+)\}/g,
        (match, name) => Object.hasOwn(args, name) ? args[name] : match));
      items.push({ key, args, expected });
    }
  }
  return items;
}

function measure(name, count, run, verify, prepare = () => {}) {
  const samples = [[], []];
  for (let i = -20; i < 101; i++) {
    const column = (i + 20) % locales.length;
    for (const v of [i & 1, 1 - (i & 1)]) {
      prepare(versions[v], column, v);
      const begin = process.hrtime.bigint();
      run(versions[v], column, v);
      const ns = Number(process.hrtime.bigint() - begin);
      verify(column, v);
      if (i >= 0) samples[v].push(ns / count);
    }
  }
  const [before, after] = samples.map(list => list.sort((a, b) => a - b));
  const pair = list => [list[50], list[95]].map(n => n.toFixed(2)).join('/');
  console.log(name, 'p50/p95 ns', pair(before), '->', pair(after), 'p50', (before[50] / after[50]).toFixed(2) + 'x');
}

async function openPages() {
  const docs = [];
  const bindings = [];
  for (const page of ['index', 'lens', 'selector']) {
    const { document } = await start(page, { ui_lang: 'en', profiles: [], base_url: 'http://localhost' });
    docs.push(document);
    for (const attr of ['textContent', 'title', 'aria-label', 'placeholder', 'alt']) {
      const marker = attr === 'textContent' ? 'data-i18n' : 'data-i18n-' + attr;
      for (const node of document.querySelectorAll('[' + marker + ']')) {
        bindings.push({ node, attr, row: messages[node[marker]] });
      }
    }
  }
  return { docs, bindings };
}

async function main() {
  const pages = [await openPages(), await openPages()];
  const size = pages[0].bindings.length;
  assert.ok(size > 0);
  assert.equal(size, pages[1].bindings.length);
  console.log(process.argv[2] || 'stdin', '-> workspace |', catalog.length, 'keys |', size, 'bindings | 20 + 101 pairs');
  const cases = ['plain', 'formatted'];
  if (process.argv[3] === '--audit5') cases.push('partial');
  for (const name of cases) {
    const formatted = name !== 'plain';
    const partial = name === 'partial';
    const rows = catalog.filter(({ names }) =>
      partial ? new Set(names).size > 1 : Boolean(names.length) === formatted);
    assert.ok(rows.length > 0);
    const items = examples(rows, partial);
    const results = new Array(items.length);
    measure(name + ' (' + rows.length + ')', results.length, api => {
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
  measure('apply (3 pages)', 1, apply, verify);
  measure('reapply (3 pages)', 1, apply, verify, apply);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
