// Offline UI path. No wall-clock network, native work or layout in the timings.
const assert = require('node:assert/strict');
const { start, flush } = require('../tests/ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');
const batch = 16;
const rounds = process.argv[2] === '--round9' ? 9 : process.argv[2] === '--round8' ? 8 : 1;
const warmup = 21, timed = 101;

function median(values) {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

async function run() {
  const pages = [];
  const profile = { id: 'default', name: 'Demo', base_url: 'http://localhost:1234', model: 'demo', temperature: 0.2 };
  let calls = 0, opens = 0, limited = false;
  const available = { current: '0.99.0', latest: '0.100.0', status: 'available' };
  for (const ui_lang of locales) {
    const { id } = await start('index', { ...profile, ui_lang, profiles: [profile], active_profile_id: profile.id }, {
      get_diagnostics: () => ({ version: available.current, total_translations: 0 }),
      check_for_updates: () => {
        calls++;
        if (limited) throw 'limited';
        return available;
      },
      open_releases: () => opens++,
    });
    await id('btn-settings').click();
    await flush();
    pages.push({ button: id('btn-check-updates'), status: id('update-status') });
  }
  assert.equal(calls, 0);
  if (rounds > 1) console.log('Median / 中位数 / 中位數 × ' + rounds);
  console.log(`UI · µs/check · ${warmup} warm-up + ${timed} timed batches × ${batch}`);
  for (const rateLimited of [false, true]) {
    limited = rateLimited;
    const samples = [], p50 = [], p95 = [];
    for (let n = 0; n < (warmup + timed) * rounds; n++) {
      const index = n % pages.length;
      const { button, status } = pages[index];
      const before = calls;
      const start = process.hrtime.bigint();
      for (let i = 0; i < batch; i++) await button.click();
      const us = Number(process.hrtime.bigint() - start) / 1000 / batch;
      assert.equal(calls - before, batch);
      assert.equal(button['aria-disabled'], 'false');
      assert.equal(status.textContent, limited ? messages.updateLimited[index]
        : messages.updateAvailable[index].replace('{latest}', available.latest));
      if (n % (warmup + timed) >= warmup) samples.push(us);
      if (samples.length === timed) {
        samples.sort((a, b) => a - b);
        p50.push(samples[50]);
        p95.push(samples[95]);
        samples.length = 0;
      }
    }
    assert.equal(p50.length, rounds);
    console.log(limited ? 'limited   ' : 'available ', 'p50', median(p50).toFixed(3), ' p95', median(p95).toFixed(3));
  }
  assert.equal(calls, 2 * rounds * (warmup + timed) * batch);
  assert.equal(opens, 0);
  console.log('manual checks:', calls, 'automatic checks: 0, browser opens:', opens);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
