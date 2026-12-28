// Replay only the startup status reads or a real pin control in each loaded main window.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');

const baseline = readFileSync(0, 'utf8');
const warmup = 10, pairs = 101, batch = 16;

async function runner(before) {
  let pinned = false, reads = 0, writes = 0;
  const page = await start('index', {}, {
    is_pinned() { reads++; return pinned; },
    hotkey_status() { reads++; return []; },
    window_startup_status() { reads++; return { pinned, hotkey_errors: [] }; },
    set_pinned(args) { writes++; pinned = args.pinned; },
  }, undefined, before ? baseline : undefined);
  const button = page.id('btn-pin');
  const expectedReads = before ? 2 : 1;
  assert.equal(reads, expectedReads);
  assert.equal(writes, 0);

  // The baseline's two calls were inline. Replay that exact block, without config,
  // permission or lexicon work, and restore the HTML defaults outside the timer.
  const first = baseline.indexOf('updatePin(false);');
  const end = baseline.indexOf("invoke('get_config').then", first);
  assert.ok(first >= 0 && end > first);
  const startup = before
    ? vm.runInContext('() => {\n' + baseline.slice(first, end) + '\n}', page.window)
    : page.window.initWindowStatus;
  const reset = vm.runInContext('() => { pinned = null; }', page.window);
  const actions = {
    startup, reload: startup,
    click: () => button.click(),
    shortcut: () => page.keydown('p', { metaKey: true }),
  };
  return async function sample(name) {
    const init = name === 'startup' || name === 'reload';
    const action = actions[name];
    let total = 0;
    for (let i = 0; i < batch; i++) {
      if (init) {
        reset();
        button.classList.remove('on');
        button.setAttribute('aria-pressed', 'false');
        button.title = messages.pinTip[0];
        pinned = name === 'reload';
      }
      reads = writes = 0;
      const expected = init ? pinned : !pinned;
      const t = process.hrtime.bigint();
      action();
      // Drain the same mock IPC and cross-context promise jobs on both sides.
      for (let step = 0; step < 4; step++) await Promise.resolve();
      total += Number(process.hrtime.bigint() - t);
      assert.equal(reads, init ? expectedReads : 0);
      assert.equal(writes, init ? 0 : 1);
      assert.equal(pinned, expected);
      assert.equal(button.disabled, false);
      assert.equal(button['aria-pressed'], String(expected));
      assert.equal(button.title, messages[expected ? 'unpinTip' : 'pinTip'][0]);
      if (before) assert.equal(button.classList.contains('on'), expected);
    }
    return total / batch / 1000;
  };
}

function stats(samples) {
  samples.sort((a, b) => a - b);
  return [0.5, 0.95].map(q => samples[Math.ceil(q * samples.length) - 1].toFixed(3)).join('/');
}

async function main() {
  const versions = [await runner(true), await runner(false)];
  console.log('Pin / 置顶 / 置頂 · µs/op p50/p95 · %d × %d · mock IPC / 模拟 / 模擬', pairs, batch);
  for (const [name, label] of [
    ['startup', 'Unpinned / 未置顶 / 未置頂'],
    ['reload', 'Pinned reload / 置顶重载 / 置頂重載'],
    ['click', 'Click / 点击 / 點選'],
    ['shortcut', '⌘P'],
  ]) {
    const times = [[], []];
    for (let i = 0; i < warmup + pairs; i++) {
      for (const index of i % 2 ? [1, 0] : [0, 1]) {
        const time = await versions[index](name);
        if (i >= warmup) times[index].push(time);
      }
    }
    console.log('%s  %s → %s', label, stats(times[0]), stats(times[1]));
  }
  console.log('Status reads / 状态读取 / 狀態讀取  2 → 1');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
