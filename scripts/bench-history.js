// Short offline benchmark for the history search used by the webview.
// It measures filtering only, without IPC, DOM layout or disk I/O.
const { performance } = require('node:perf_hooks');
const H = require('../ui/lib/helpers.js');

const SAMPLES = 101;

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return [0.5, 0.95].map(p => sorted[Math.ceil(sorted.length * p) - 1].toFixed(2)).join('/');
}

function makeEntries(size) {
  return Array.from({ length: size }, (_, i) => ({
    id: i + 1,
    source: `word-${i} example sentence`,
    result: `meaning-${i} 释义`,
    mode: i % 4 === 0 ? 'dict' : 'translate',
    app: i % 2 ? 'Safari' : 'Books',
    pinned: i % 29 === 0,
    ts: i + 1,
  }));
}

for (const size of [1000, 5000, 20000]) {
  const entries = makeEntries(size);
  const times = [];
  for (let i = -20; i < SAMPLES; i++) {
    const query = i % 2 ? `word-${Math.floor(size / 2)}` : 'missing-history-term';
    const start = performance.now();
    const matches = H.filterHistory(entries, { query, filter: i % 3 === 0 ? 'dict' : 'all' });
    const elapsed = (performance.now() - start) * 1000;
    if (i >= 0) times.push(elapsed);
    // Check the exact subset outside the measured interval.
    const index = Math.floor(size / 2);
    const hit = i % 2 && (i % 3 !== 0 || index % 4 === 0);
    if (matches.length !== (hit ? 1 : 0) || (hit && matches[0] !== entries[index])) {
      throw new Error('unexpected history search result');
    }
  }
  console.log(`${String(size).padStart(5)} records | search p50/p95 ${stats(times)} µs`);
}
