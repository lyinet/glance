// Offline. Real theme handlers, synthetic events, in-memory storage and DOM.
const assert = require('node:assert/strict');
const { openTheme } = require('../tests/theme-harness.js');

const warmup = 20, samples = 101, batch = 128;
async function measure(scenario, stored, actions, changes, writes) {
  const app = await openTheme({ stored });
  const change = app.id('ui-theme').onchange;
  const steps = actions.map(action => {
    if (typeof action === 'boolean') return () => app.system(action);
    const event = { target: app.id('theme-' + action) };
    return () => change(event);
  });
  const times = [];
  for (let i = 0; i < warmup + samples; i++) {
    const start = process.hrtime.bigint();
    for (let j = 0; j < batch; j++) steps[j % 2]();
    const elapsed = Number(process.hrtime.bigint() - start);
    if (i >= warmup) times.push(elapsed / batch);
    const events = (i + 1) * batch;
    assert.equal(app.theme(), 'light');
    assert.equal(app.storage.value, stored);
    assert.deepEqual(app.stats, { changes: changes * events, writes: writes * events, reads: 1, listeners: 1 });
  }
  times.sort((a, b) => a - b);
  const percentile = p => times[Math.ceil(times.length * p) - 1].toFixed(2);
  console.log([scenario, percentile(.50), percentile(.95), changes, writes].join('\t'));
}

async function run() {
  console.log({ warmup, samples, batch });
  console.log('scenario\tp50_ns\tp95_ns\troot_writes/event\tstorage_writes/event');
  await measure('manual', 'light', ['dark', 'light'], 1, 1);
  await measure('follow', 'system', [true, false], 1, 0);
  await measure('fixed', 'light', [true, false], 0, 0);
  await measure('same_color', 'system', ['light', 'system'], 0, 1);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
