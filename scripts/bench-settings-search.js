#!/usr/bin/env node
// Offline, synthetic. Compare identical queries with and without index reuse.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const indexSettings = require('../ui/lib/settings-search.js');
const messages = require('../ui/lib/messages.js');
const { start } = require('../tests/ui-harness.js');

if (process.argv.length !== 2) {
  console.error('Usage / 用法 / 用法: node --single-threaded scripts/bench-settings-search.js');
  process.exit(2);
}

const cases = [
  ['  ＯＣＲ ', 'ocr'], ['TRANSLATION 目標', 'target'], ['deepseek', 'siliconflow'],
  ['快捷键', 'hotkeys'], ['自動複製', 'autoCopy'], ['launch', 'autoStart'],
  ['github', 'softwareUpdates'], ['screen recording', 'diagnostics'],
  ['history limit', 'historyLimit'], ['重設', 'settingsReset'],
  ['translation Japanese', 'ocr', 'target'], ['nonexistent-setting'], [''],
];

async function run() {
  const page = await start('index', { ui_lang: 'en', profiles: [] });
  await page.id('btn-settings').click();
  const rows = page.document.querySelectorAll('[data-setting]');
  const input = page.id('settings-search');
  const expected = cases.map(([query, ...keys]) => {
    if (!query) return rows;
    const matches = rows.filter(row => keys.some(key => row.getAttribute('data-setting').split(' ').includes(key)));
    assert.equal(matches.length, keys.length, query);
    return matches;
  });
  const cached = indexSettings(rows, messages);
  const jobs = [
    ['Rebuild / 重建 / 重建', query => indexSettings(rows, messages)(query)],
    ['Reuse / 复用 / 重用', cached],
    ['UI mock / 模拟界面 / 模擬介面', query => { input.value = query; input.oninput(); }],
  ].map(([name, query]) => ({ name, query, samples: [] }));

  for (let round = -10; round < 51; round++) {
    for (const job of round % 2 ? jobs.slice().reverse() : jobs) {
      let elapsed = 0;
      for (let i = 0; i < cases.length; i++) {
        const query = cases[i][0];
        const start = performance.now();
        const result = job.query(query);
        elapsed += performance.now() - start;
        // Check every row in display order, outside the timer.
        const actual = result ? result.map(hit => hit.row) : rows.filter(row => !row.hidden);
        assert.equal(actual.length, expected[i].length, query);
        for (let j = 0; j < actual.length; j++) assert.equal(actual[j], expected[i][j], query);
      }
      if (round >= 0) job.samples.push(1000 * elapsed / cases.length);
    }
  }
  console.log(`µs/query · 每次查询 · 每次查詢 | ${rows.length} × ${cases.length} · 51 | p50 / p95`);
  for (const job of jobs) {
    job.samples.sort((a, b) => a - b);
    console.log(job.name, job.samples[25].toFixed(2), '/', job.samples[48].toFixed(2));
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
