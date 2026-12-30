// Replay startup reads, pin controls and confirmed state changes in loaded main windows.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { read, start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');

const reverse = process.argv[2] === '--reverse';
const [baseline, helpers, html] = readFileSync(0, 'utf8').split('\0');
assert.ok(baseline && helpers && html, 'Missing baseline / 缺少基线 / 缺少基準');
const baselineScripts = { 'main.js': baseline, 'lib/helpers.js': helpers, 'index.html': html };
const warmup = 32, pairs = 52, batch = 16;
const renderBatch = 127; // Odd so every batch must end on the opposite action.
const dispatchOnly = name => ['repeat', 'busy', 'input', 'switch', 'fresh'].includes(name);
const focusPair = () => [{ tagName: 'BUTTON' }, { tagName: 'INPUT' }];

async function runner(before) {
  let pinned = false, reads = 0, writes = 0;
  let hold = false, release, missingStatus = false;
  const page = await start('index', {}, {
    is_pinned() { reads++; return pinned; },
    hotkey_status() { reads++; return []; },
    window_startup_status() { reads++; return missingStatus ? {} : { pinned, hotkey_errors: [] }; },
    set_pinned(args) {
      writes++;
      if (hold) return new Promise(resolve => {
        release = () => { pinned = args.pinned; resolve(); };
      });
      pinned = args.pinned;
    },
  }, undefined, before ? baselineScripts : undefined);
  const button = page.id('btn-pin');
  const initiallyDisabled = /<button id="btn-pin"[^>]*\sdisabled(?=\s|>)/.test(before ? html : read('index.html'));
  const targets = {
    body: page.document.body, button: page.id('btn-close'), input: page.document.createElement('input'),
    translation: page.id('translation'), source: page.id('source-view'),
  };
  const pair = focusPair();
  targets.body.tagName = 'BODY';
  assert.equal(targets.button.tagName, 'BUTTON');
  assert.equal(targets.input.tagName, 'INPUT');
  assert.equal(targets.translation.tagName, 'DIV');
  assert.equal(targets.source.tagName, 'DIV');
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
  // A fresh WebView has no tooltips cached by a previous click or reload.
  const reset = vm.runInContext(`() => {
    pinned = null;
    if (typeof pinBusy === 'boolean') pinBusy = true;
    if (typeof readLocalLabels === 'function') localLabels = readLocalLabels();
  }`, page.window);
  const render = vm.runInContext(
    'typeof setPin === "function" ? setPin : value => { pinned = value; renderPin(); }', page.window);
  const actions = {
    startup, reload: startup,
    click: () => button.click(),
    shortcut: () => page.keydown('p', { metaKey: true }),
  };
  function checkPin(expected) {
    assert.equal(pinned, expected);
    checkButton(expected);
  }
  function checkButton(expected) {
    assert.equal(button['aria-pressed'], String(expected));
    assert.equal(button['aria-label'], messages.pin[0]);
    assert.equal(button.title, messages[expected ? 'unpinTip' : 'pinTip'][0]);
    if (legacy) assert.equal(button.classList.contains('on'), expected);
  }
  // Replay confirmed values without clicks, IPC or draining promise jobs.
  function sampleRender() {
    reads = writes = 0;
    const initial = button['aria-pressed'] === 'true';
    let value = initial;
    const t = process.hrtime.bigint();
    for (let i = 0; i < renderBatch; i++) {
      value = !value;
      render(value);
    }
    const elapsed = Number(process.hrtime.bigint() - t);
    assert.equal(reads, 0);
    assert.equal(writes, 0);
    assert.equal(button.disabled, false);
    checkButton(!initial);
    return elapsed / renderBatch / 1000;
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
  // Same tag sequence and event shape, with either reused or unseen controls.
  function sampleFocus(fresh) {
    const nodes = [];
    for (let i = 0; i < batch; i += 2) nodes.push(...(fresh ? focusPair() : pair));
    const flags = { metaKey: true, repeat: true };
    reads = writes = 0;
    let handled = 0;
    const t = process.hrtime.bigint();
    for (const node of nodes) {
      page.document.activeElement = node;
      handled += page.keydown('p', flags);
    }
    const elapsed = Number(process.hrtime.bigint() - t);
    assert.equal(handled, batch / 2);
    assert.equal(reads + writes, 0);
    return elapsed / batch / 1000;
  }
  function resetStartup(isPinned) {
    reset();
    button.disabled = initiallyDisabled;
    button.classList.remove('on');
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('data-i18n-title', 'pinTip');
    button.title = messages.pinTip[0];
    pinned = isPinned;
  }
  async function sample(name, focus = 'body', operations) {
    if (name === 'render') return sampleRender();
    if (name === 'switch' || name === 'fresh') return sampleFocus(name === 'fresh');
    page.document.activeElement = targets[focus];
    if (dispatchOnly(name)) return sampleBlocked(name);
    const init = name === 'startup' || name === 'reload';
    const action = actions[name];
    let total = 0;
    for (let i = 0; i < batch; i++) {
      if (init) resetStartup(name === 'reload');
      reads = writes = 0;
      const expected = init ? pinned : !pinned;
      const t = process.hrtime.bigint();
      const result = action();
      // Drain the same mock IPC and cross-context promise jobs on both sides.
      for (let step = 0; step < 4; step++) await Promise.resolve();
      const elapsed = Number(process.hrtime.bigint() - t);
      total += elapsed;
      if (operations) operations.push(elapsed / 1000);
      assert.equal(reads, init ? expectedReads : 0);
      assert.equal(writes, init ? 0 : 1);
      if (action === actions.shortcut) assert.equal(result, true);
      assert.equal(button.disabled, false);
      checkPin(expected);
    }
    return total / batch / 1000;
  }
  // Install access counters only after timing, so they cannot skew dispatch.
  async function buttonAccesses() {
    resetStartup(false);
    let disabled = button.disabled, disabledReads = 0;
    const changes = [];
    Object.defineProperty(button, 'disabled', {
      get() { disabledReads++; return disabled; },
      set(value) { changes.push(value); disabled = value; },
    });
    startup();
    if (!legacy) assert.equal(button.disabled, true);
    for (let step = 0; step < 4; step++) await Promise.resolve();
    assert.equal(button.disabled, false);
    checkPin(false);
    if (!legacy) assert.deepEqual(changes, initiallyDisabled ? [false] : [true, false]);
    const startupWrites = changes.length;

    // Count a fresh press while a real click handler awaits mock confirmation.
    page.document.activeElement = targets.body;
    reads = writes = 0;
    hold = true;
    const pending = button.click();
    assert.equal(disabled, true);
    disabledReads = 0;
    let repeatReads = 0, handled = false;
    page.document.dispatchEvent({
      type: 'keydown', key: 'p', metaKey: true,
      get repeat() { repeatReads++; return false; },
      preventDefault() { handled = true; },
    });
    assert.equal(handled, true);
    const pendingReads = [disabledReads, repeatReads];
    if (!before) assert.deepEqual(pendingReads, [0, 0]);
    assert.equal(reads, 0);
    assert.equal(writes, 1);
    checkPin(false);
    hold = false;
    release();
    release = undefined;
    await pending;
    assert.equal(disabled, false);
    assert.equal(writes, 1);
    checkPin(true);
    return { startupWrites, pendingReads };
  }
  // Count a partial startup reply superseded by a save, outside timed batches.
  async function readsAfterSave() {
    resetStartup(true);
    reads = writes = 0;
    missingStatus = true;
    const pending = startup();
    vm.runInContext('hotkeyStatusPending = false', page.window);
    await pending;
    assert.equal(writes, 0);
    assert.equal(button.disabled, false);
    checkPin(true);
    assert.ok(reads === 2 || (before && reads === 3));
    return reads;
  }
  // Instrument the tag list only after timing, using the same alternating pair.
  function focusAccesses() {
    const tags = page.window.GlanceHelpers.EDITABLE_TAGS;
    let tagReads = 0, searches = 0;
    const nodes = ['BUTTON', 'INPUT'].map(tag => ({ get tagName() { tagReads++; return tag; } }));
    tags.includes = function (tag) {
      searches++;
      return Array.prototype.includes.call(this, tag);
    };
    reads = writes = 0;
    try {
      for (let i = 0; i < batch; i++) {
        page.document.activeElement = nodes[i % 2];
        assert.equal(page.keydown('p', { metaKey: true, repeat: true }), i % 2 === 0);
      }
    } finally {
      delete tags.includes;
    }
    assert.equal(reads + writes, 0);
    if (!before) assert.deepEqual([tagReads, searches], [batch, 0]);
    return [tagReads, searches];
  }
  // Count only modifier and body tag getters, after all timing. Dispatch
  // directly so the harness's own keyboard defaults cannot add reads.
  function chordReads() {
    const doc = page.document;
    let count = 0;
    Object.defineProperty(doc.body, 'tagName', { get() { count++; return 'BODY'; } });
    function repeat(command) {
      doc.activeElement = doc.body;
      count = reads = writes = 0;
      let handled = false;
      doc.dispatchEvent({
        type: 'keydown', key: 'p', repeat: true,
        get metaKey() { count++; return command; },
        get ctrlKey() { count++; return !command; },
        get shiftKey() { count++; return false; },
        preventDefault() { handled = true; },
      });
      assert.equal(handled, true);
      assert.equal(reads + writes, 0);
      if (!before) assert.equal(count, 3);
      return count;
    }
    const main = [repeat(true), repeat(false)];
    page.window.showView('settings');
    return { main, settings: [repeat(true), repeat(false)] };
  }
  return { sample, expectedReads, buttonAccesses, readsAfterSave, focusAccesses, chordReads, index: before ? 0 : 1 };
}

function stats(samples) {
  samples.sort((a, b) => a - b);
  return [0.5, 0.95].map(q => samples[Math.ceil(q * samples.length) - 1].toFixed(3)).join('/');
}

async function main() {
  const render = { name: 'render', times: [[], []] };
  const scenarios = [
    ['startup', 'Unpinned / 未置顶 / 未置頂'],
    ['reload', 'Pinned reload / 置顶重载 / 置頂重載'],
    ['click', 'Click / 点击 / 點選'],
    ['shortcut', '⌘P'],
    ['shortcut', '⌘P button focused / 按钮焦点 / 按鈕焦點', 'button'],
    ['shortcut', '⌘P translation focused / 译文区焦点 / 譯文區焦點', 'translation'],
    ['shortcut', '⌘P source focused / 原文区焦点 / 原文區焦點', 'source'],
    ['repeat', '⌘P repeat / 长按 / 長按'],
    ['busy', '⌘P pending / 等待确认 / 等待確認'],
    ['repeat', '⌘P button repeat / 按钮长按 / 按鈕長按', 'button'],
    ['busy', '⌘P button pending / 按钮等待确认 / 按鈕等待確認', 'button'],
    ['repeat', '⌘P translation repeat / 译文区长按 / 譯文區長按', 'translation'],
    ['busy', '⌘P translation pending / 译文区等待确认 / 譯文區等待確認', 'translation'],
    ['repeat', '⌘P source repeat / 原文区长按 / 原文區長按', 'source'],
    ['busy', '⌘P source pending / 原文区等待确认 / 原文區等待確認', 'source'],
    ['input', '⌘P input / 输入框 / 輸入框', 'input'],
    ['switch', '⌘P alternating focus / 焦点交替 / 焦點交替'],
    ['fresh', '⌘P new controls / 新控件 / 新控制項'],
  ].map(([name, label, focus]) => ({
    name, label, focus, times: [[], []], operations: dispatchOnly(name) ? null : [[], []],
  }));
  async function measureGroup(runners, group) {
    const reversed = [runners[1], runners[0]];
    // Warm every focus and event shape before timing any of them.
    for (let i = 0; i < warmup + pairs; i++) {
      for (const { name, focus, times, operations } of group) {
        for (const runner of i % 2 ? reversed : runners) {
          const time = await runner.sample(name, focus, i >= warmup && operations?.[runner.index]);
          if (i >= warmup) times[runner.index].push(time);
        }
      }
    }
  }
  async function measure(runners) {
    // Keep dispatch-only samples apart from the batches of IPC completions.
    await measureGroup(runners, scenarios.filter(({ name }) => !dispatchOnly(name)));
    await measureGroup(runners, scenarios.filter(({ name }) => dispatchOnly(name)));
    await measureGroup(runners, [render]);
  }
  // Reverse both page creation and the first timed pair on the second pass.
  const versions = [await runner(!reverse), await runner(reverse)];
  await measure(versions);
  await measure([await runner(reverse), await runner(!reverse)]);
  if (reverse) versions.reverse(); // Always report baseline → working tree.
  console.log('Pin / 置顶 / 置頂 · Batch means / 批均值 / 批次平均 · µs/op p50/p95 · 2 × %d × %d · mock IPC / 模拟 / 模擬', pairs, batch);
  for (const { label, times } of scenarios) {
    console.log('%s  %s → %s', label, stats(times[0]), stats(times[1]));
  }
  console.log('Confirmed UI / 确认后更新 / 確認後更新 · 2 × %d × %d  %s → %s',
    pairs, renderBatch, stats(render.times[0]), stats(render.times[1]));
  // IPC scenarios already time each action. A slow action can skew a whole batch.
  console.log('Individual actions / 单次操作 / 單次操作 · µs p50/p95 · %d', 2 * pairs * batch);
  for (const { label, operations } of scenarios) {
    if (!operations) continue;
    for (const samples of operations) assert.equal(samples.length, 2 * pairs * batch);
    console.log('%s  %s → %s', label, stats(operations[0]), stats(operations[1]));
  }
  console.log('Status reads / 状态读取 / 狀態讀取  %d → %d', versions[0].expectedReads, versions[1].expectedReads);
  const base = await versions[0].buttonAccesses();
  const work = await versions[1].buttonAccesses();
  console.log('Startup disabled writes / 启动禁用属性写入 / 啟動停用屬性寫入  %d → %d',
    base.startupWrites, work.startupWrites);
  console.log('Pending ⌘P reads / 等待确认时再按 ⌘P 的读取次数 / 等待確認時再按 ⌘P 的讀取次數 (disabled/repeat)  %s → %s',
    base.pendingReads.join('/'), work.pendingReads.join('/'));
  // Older windows always used two independent reads, with no combined reply.
  if (versions[0].expectedReads === 1) {
    console.log('Startup reads across save / 保存期间启动读取 / 儲存期間啟動讀取  %d → %d',
      await versions[0].readsAfterSave(), await versions[1].readsAfterSave());
  }
  console.log('Alternating focus × %d (tag reads/list searches) / 焦点交替（标签读取/列表查找） / 焦點交替（標籤讀取/清單查找）  %s → %s',
    batch, ...versions.map(version => version.focusAccesses().join('/')));
  const [a, b] = versions.map(version => version.chordReads());
  console.log('Modifier + body tag reads (⌘P/Ctrl+P) / 修饰键与主体标签读取 / 修飾鍵與主體標籤讀取');
  console.log('Main / 主界面 / 主畫面  %s → %s', a.main.join('/'), b.main.join('/'));
  console.log('Settings / 设置 / 設定  %s → %s', a.settings.join('/'), b.settings.join('/'));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
