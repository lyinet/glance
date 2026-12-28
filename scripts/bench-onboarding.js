// Offline permission refresh only. The two versions share the same bridge and locale table.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start, flush, read } = require('../tests/ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');
const baseline = process.argv[2];
const five = process.argv[3] === '--five';
const compare = five || process.argv[3] === '--compare';
if (!baseline) throw new Error('./scripts/bench-onboarding.sh');
const [main, html] = fs.readFileSync(0, 'utf8').split('\0');
assert.ok(main && html, baseline);
const previous = { 'index.html': html, 'main.js': main };
const current = { 'index.html': read('index.html'), 'main.js': read('main.js') };
const clock = process.hrtime.bigint;
const warmup = 21, pairs = 101, batch = 16;

// Avoid a linear scan through simulated HTML nodes on each ID lookup.
function indexIds(document) {
  const byId = new Map(document.querySelectorAll('[id]').map(node => ['#' + node.id, node]));
  document.querySelector = selector => byId.get(selector);
}

// A new, unconfigured window per sample. Only time the first permission render,
// after its saved locale and service state have loaded, before any focus event.
async function firstRender(column, scripts) {
  let answer;
  const pending = new Promise(resolve => { answer = resolve; });
  const { id, window, document } = await start('index', {
    ui_lang: locales[column], base_url: 'https://example.invalid', model: 'demo',
  }, { check_screen_permission: () => pending }, undefined, scripts);
  indexIds(document);
  assert.equal(id('onb-settings').hidden, false);
  assert.equal(id('onb-perm').textContent, messages.checking[column]);
  const render = window.renderPermission;
  let elapsed, renders = 0;
  window.renderPermission = (...args) => {
    renders++;
    const t = clock();
    render(...args);
    elapsed = Number(clock() - t) / 1000;
  };
  answer(false);
  await flush();
  assert.equal(renders, 1);
  assert.ok(Number.isFinite(elapsed));
  assert.equal(id('onboarding').hidden, false);
  assert.equal(id('onb-key-tag').hidden, true);
  assert.equal(id('onb-perm-actions').hidden, false);
  for (const name of ['onb-perm', 'top-perm', 'diag-perm']) {
    assert.equal(id(name).textContent, messages.denied[column]);
    assert.equal(id(name).classList.contains('bad'), true);
  }
  return elapsed;
}

async function open(column, scripts) {
  let access = false, checks = 0;
  const { id, window, document } = await start('index', {
    ui_lang: locales[column], base_url: 'http://localhost:1234', model: 'demo',
  }, { check_screen_permission() { checks++; return access; } }, undefined, scripts);
  indexIds(document);
  const refresh = window.refreshPermission;
  const tags = ['onb-perm', 'top-perm', 'diag-perm'].map(id);
  const recheck = id('onb-recheck'), feedback = id('onb-perm-msg');
  function verifyDenial() {
    assert.equal(feedback.hidden, false);
    assert.equal(feedback.textContent, messages.permissionStillDenied[column]);
    assert.equal(feedback.classList.contains('bad'), true);
    assert.equal(recheck.getAttribute('aria-disabled'), 'false');
  }
  function verify() {
    const granted = access === true;
    const label = granted ? 'granted' : access === false ? 'denied' : 'permissionUnknown';
    for (const node of tags) {
      assert.equal(node.textContent, messages[label][column]);
      assert.equal(node.classList.contains('ok'), granted);
      assert.equal(node.classList.contains('bad'), access === false);
    }
    for (const name of ['onboarding', 'settings-perm-banner', 'onb-perm-actions', 'btn-open-perm']) {
      assert.equal(id(name).hidden, granted, name);
    }
    assert.equal(id('empty-default').hidden, !granted);
  }
  return {
    async sample(initial, alternate, manual) {
      access = initial;
      await refresh();
      verify();
      if (manual) {
        await recheck.click();
        verifyDenial();
      }
      const before = checks;
      const t = clock();
      if (manual) {
        for (let n = 0; n < batch; n++) await recheck.click();
      } else {
        for (let n = 0; n < batch; n++) {
          access = n % 2 ? initial : alternate;
          await refresh();
        }
      }
      const ns = Number(clock() - t);
      assert.equal(checks - before, batch);
      verify();
      if (manual) verifyDenial();
      return ns / batch / 1000;
    },
    async audit() {
      // Count writes separately so instrumentation does not alter the timings.
      let writes = 0, visibility = 0, styles = 0;
      for (const tag of tags) {
        const descriptor = Object.getOwnPropertyDescriptor(tag, 'textContent');
        Object.defineProperty(tag, 'textContent', { ...descriptor, set(value) {
          writes++;
          descriptor.set.call(this, value);
        } });
      }
      if (compare) {
        for (const { classList } of tags) {
          for (const method of ['toggle', 'replace']) {
            const apply = classList[method];
            classList[method] = (...args) => { styles++; return apply(...args); };
          }
        }
        for (const name of ['setup-loading', 'onboarding', 'empty-default', 'onb-capture',
          'onb-perm-actions', 'onb-perm-tip', 'settings-perm-banner', 'onb-perm-open',
          'onb-perm-reveal', 'btn-top-open-perm', 'btn-top-reveal-app', 'btn-open-perm', 'btn-reveal-app']) {
          const node = id(name);
          let hidden = node.hidden;
          Object.defineProperty(node, 'hidden', {
            get() { return hidden; }, set(value) { visibility++; hidden = value; },
          });
        }
      }
      async function check(next) {
        const changed = access !== next;
        writes = visibility = styles = 0;
        access = next;
        await refresh();
        verify();
        assert.equal(writes, (scripts === previous && !compare) || changed ? 3 : 0);
        if (!changed) assert.equal(visibility + styles, 0);
        return { visibility, styles };
      }
      const grant = await check(true);
      await check(true);
      assert.deepEqual(await check(false), grant);
      await check(false);
      if (!compare) return;
      const unknown = await check(null);
      assert.deepEqual(await check(false), unknown);
      if (!five) return { grant, unknown };
      // Start hidden to include the first announcement in the five clicks.
      assert.equal(feedback.hidden, true);
      let hidden = feedback.hidden, notices = 0;
      Object.defineProperty(feedback, 'hidden', {
        get() { return hidden; }, set(value) { notices++; hidden = value; },
      });
      const before = checks;
      for (let n = 0; n < 5; n++) {
        await recheck.click();
        verifyDenial();
      }
      assert.equal(checks - before, 5);
      assert.equal(notices, scripts === previous ? 10 : 1);
      return { grant, unknown, notices };
    },
  };
}

function stats(samples) {
  samples.sort((a, b) => a - b);
  return [0.5, 0.95].map(p => samples[Math.ceil(samples.length * p) - 1].toFixed(3)).join('/');
}
async function run() {
  const first = [[], []];
  for (let n = 0; n < 24; n++) {
    for (const side of n % 2 ? [1, 0] : [0, 1]) {
      const time = await firstRender(n % locales.length, side ? current : previous);
      if (n >= 3) first[side].push(time);
    }
  }
  console.log(`${baseline} / worktree  µs p50/p95  ${process.version}`);
  console.log('first denied render 3+21', ...first.map(stats));
  const pages = [];
  for (const column of locales.keys()) pages.push([await open(column, previous), await open(column, current)]);
  console.log(`refresh  ${warmup}+${pairs} × ${batch}`);
  for (const [name, initial, alternate, manual] of [
    ['denied', false, false], ['granted', true, true], ['toggle', false, true],
    ...(compare ? [['denied/unknown', false, null]] : []),
    ...(five ? [['manual-denied', false, false, true]] : []),
  ]) {
    const samples = [[], []];
    for (let n = 0; n < warmup + pairs; n++) {
      const pair = pages[n % pages.length];
      for (const side of n % 2 ? [1, 0] : [0, 1]) {
        const time = await pair[side].sample(initial, alternate, manual);
        if (n >= warmup) samples[side].push(time);
      }
    }
    console.log(name, ...samples.map(stats));
  }
  let counts;
  for (const [before, after] of pages) {
    const pair = [await before.audit(), await after.audit()];
    if (counts) assert.deepEqual(pair, counts);
    counts = pair;
  }
  console.log('status text writes/check  stable %d → 0  change 3 → 3', compare ? 0 : 3);
  if (compare) {
    const [before, after] = counts;
    assert.deepEqual(after.grant, { visibility: 7, styles: 3 });
    assert.deepEqual(after.unknown, { visibility: 0, styles: 3 });
    if (five) console.log('notice hidden writes/5 clicks  %d → %d', before.notices, after.notices);
    for (const [key, label] of [['visibility', 'hidden writes'], ['styles', 'classList calls']]) {
      console.log(label + '/check  toggle %d → %d  denied/unknown %d → %d',
        before.grant[key], after.grant[key], before.unknown[key], after.unknown[key]);
    }
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
