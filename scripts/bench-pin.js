// Replay only the startup status reads or a real pin control in each loaded main window.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');

const [baseline, helpers] = readFileSync(0, 'utf8').split('\0');
assert.ok(baseline && helpers, 'Missing baseline / 缺少基线 / 缺少基準');
const baselineScripts = { 'main.js': baseline, 'lib/helpers.js': helpers };
const warmup = 32, pairs = 52, batch = 16;

async function runner(before) {
  let pinned = false, reads = 0, writes = 0;
  let hold = false, release;
  const page = await start('index', {}, {
    is_pinned() { reads++; return pinned; },
    hotkey_status() { reads++; return []; },
    window_startup_status() { reads++; return { pinned, hotkey_errors: [] }; },
    set_pinned(args) {
      writes++;
      if (hold) return new Promise(resolve => {
        release = () => { pinned = args.pinned; resolve(); };
      });
      pinned = args.pinned;
    },
  }, undefined, before ? baselineScripts : undefined);
  const button = page.id('btn-pin');
  const targets = {
    body: page.document.body, button: page.id('btn-close'), input: page.document.createElement('input'),
  };
  targets.body.tagName = 'BODY';
  assert.equal(targets.button.tagName, 'BUTTON');
  assert.equal(targets.input.tagName, 'INPUT');
  const legacy = before && !page.window.initWindowStatus;
  const expectedReads = legacy ? 2 : 1;
  assert.equal(reads, expectedReads);
  assert.equal(writes, 0);

  let startup = page.window.initWindowStatus;
  if (legacy) {
    // Before the combined command both calls were inline, just before get_config.
    const first = baseline.indexOf('updatePin(false);');
    const end = baseline.indexOf("invoke('get_config').then", first);
    assert.ok(first >= 0 && end > first);
    startup = vm.runInContext('() => {\n' + baseline.slice(first, end) + '\n}', page.window);
  }
  const reset = vm.runInContext('() => { pinned = null; }', page.window);
  const actions = {
    startup, reload: startup,
    click: () => button.click(),
    shortcut: () => page.keydown('p', { metaKey: true }),
  };
  function checkPin(expected) {
    assert.equal(pinned, expected);
    assert.equal(button['aria-pressed'], String(expected));
    assert.equal(button.title, messages[expected ? 'unpinTip' : 'pinTip'][0]);
    if (legacy) assert.equal(button.classList.contains('on'), expected);
  }
  async function sampleBlocked(name) {
    // Time only key dispatch. Keep the pending click and its confirmation outside.
    const initial = pinned;
    reads = writes = 0;
    hold = name === 'busy';
    const pending = hold ? button.click() : null;
    const flags = { metaKey: true, repeat: name === 'repeat' };
    let handled = 0;
    const t = process.hrtime.bigint();
    for (let i = 0; i < batch; i++) handled += page.keydown('p', flags);
    const elapsed = Number(process.hrtime.bigint() - t);
    assert.equal(handled, name === 'input' ? 0 : batch);
    assert.equal(reads, 0);
    assert.equal(writes, hold ? 1 : 0);
    assert.equal(button.disabled, hold);
    checkPin(initial);
    if (hold) {
      hold = false;
      release();
      release = undefined;
      await pending;
      assert.equal(writes, 1);
      assert.equal(button.disabled, false);
      checkPin(!initial);
    }
    return elapsed / batch / 1000;
  }
  async function sample(name, focus = 'body') {
    page.document.activeElement = targets[focus];
    if (name === 'repeat' || name === 'busy' || name === 'input') return sampleBlocked(name);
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
      const result = action();
      // Drain the same mock IPC and cross-context promise jobs on both sides.
      for (let step = 0; step < 4; step++) await Promise.resolve();
      total += Number(process.hrtime.bigint() - t);
      assert.equal(reads, init ? expectedReads : 0);
      assert.equal(writes, init ? 0 : 1);
      if (action === actions.shortcut) assert.equal(result, true);
      assert.equal(button.disabled, false);
      checkPin(expected);
    }
    return total / batch / 1000;
  }
  return { sample, expectedReads };
}

function stats(samples) {
  samples.sort((a, b) => a - b);
  return [0.5, 0.95].map(q => samples[Math.ceil(q * samples.length) - 1].toFixed(3)).join('/');
}

async function main() {
  const scenarios = [
    ['startup', 'Unpinned / 未置顶 / 未置頂'],
    ['reload', 'Pinned reload / 置顶重载 / 置頂重載'],
    ['click', 'Click / 点击 / 點選'],
    ['shortcut', '⌘P'],
    ['shortcut', '⌘P button focused / 按钮焦点 / 按鈕焦點', 'button'],
    ['repeat', '⌘P repeat / 长按 / 長按'],
    ['busy', '⌘P pending / 等待确认 / 等待確認'],
    ['repeat', '⌘P button repeat / 按钮长按 / 按鈕長按', 'button'],
    ['busy', '⌘P button pending / 按钮等待确认 / 按鈕等待確認', 'button'],
    ['input', '⌘P input / 输入框 / 輸入框', 'input'],
  ].map(([name, label, focus]) => ({ name, label, focus, times: [[], []] }));
  async function measure(runners) {
    for (const { name, focus, times } of scenarios) {
      for (let i = 0; i < warmup + pairs; i++) {
        for (const index of i % 2 ? [1, 0] : [0, 1]) {
          const time = await runners[index].sample(name, focus);
          if (i >= warmup) times[index].push(time);
        }
      }
    }
  }
  // Balance VM creation order independently of which version runs first.
  const versions = [await runner(true), await runner(false)];
  await measure(versions);
  await measure([await runner(false), await runner(true)].reverse());
  console.log('Pin / 置顶 / 置頂 · µs/op p50/p95 · 2 × %d × %d · mock IPC / 模拟 / 模擬', pairs, batch);
  for (const { label, times } of scenarios) {
    console.log('%s  %s → %s', label, stats(times[0]), stats(times[1]));
  }
  console.log('Status reads / 状态读取 / 狀態讀取  %d → %d', versions[0].expectedReads, versions[1].expectedReads);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
