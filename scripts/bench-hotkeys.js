// Synthetic inputs only. Both revisions use the same message catalog.
const assert = require('node:assert/strict');
const i18n = globalThis.GlanceI18n = require('../ui/lib/i18n.js');
const current = require('../ui/lib/helpers.js');
const baseline = process.argv[2] && require(process.argv[2]);
const batch = 128;
const samples = 101;
const clock = process.hrtime.bigint;
const { msg } = i18n;
const issues = (helpers, keys) => helpers.hotkeyIssues(keys);
const forSave = (helpers, input) => {
  if (helpers.inspectHotkeys) {
    const { keys, issues } = helpers.inspectHotkeys(input);
    return issues.findIndex(Boolean) === -1 ? keys : null;
  }
  return helpers.hotkeyIssues(input).findIndex(Boolean) === -1 ? input.map(helpers.normalizeHotkey) : null;
};
const record = (helpers, event) => helpers.recordedHotkey(event);

function summary(times) {
  times.sort((a, b) => a - b);
  const p = fraction => times[Math.ceil(fraction * times.length) - 1].toFixed(3);
  return p(0.5) + '/' + p(0.95);
}

function measure(name, run, cases) {
  const inputs = Array.from({ length: batch }, (_, i) => cases[i % cases.length][0]);
  const variants = (baseline ? [baseline, current] : [current]).map(helpers =>
    ({ helpers, outputs: Array(batch), times: [] }));
  const orders = [variants, variants.slice().reverse()];
  for (let round = -10; round < samples; round++) {
    for (const { helpers, outputs, times } of orders[round & 1]) {
      const start = clock();
      for (let i = 0; i < batch; i++) outputs[i] = run(helpers, inputs[i]);
      const us = Number(clock() - start) / batch / 1000;
      if (round >= 0) times.push(us);
    }
    for (const { outputs } of variants) {
      for (let i = 0; i < batch; i++) assert.deepEqual(outputs[i], cases[i % cases.length][1]);
    }
  }
  console.log(name, ...variants.map(v => summary(v.times)));
}

console.log('JS · µs/op · p50/p95', baseline ? '· A ' + process.argv[3] + ' · B' : '·', 'worktree / 工作区 / 工作區');
const draft = last => ['CommandOrControl+Shift+1', 'CommandOrControl+Shift+2', last];
const clear = ['', '', ''];
const duplicate = action => msg('hotkeyConflict', { action: msg(action) });
const reserved = ['', '', msg('hotkeyReserved')];
measure('valid / 有效 / 有效', issues, [[draft('CommandOrControl+Shift+3'), clear]]);
measure('alias / 别名重复 / 別名重複', issues, [
  [draft('shift+cmd+digit1'), [duplicate('lens'), '', duplicate('capture')]],
]);
measure('local / 窗口冲突 / 視窗衝突', issues, [[draft('Command+P'), reserved]]);

if (baseline) {
  const invalid = ['', '', msg('hotkeyInvalid')];
  measure('edit / 改一栏 / 改一欄', issues, [
    [draft(''), clear], [draft('C'), invalid], [draft('Cmd+'), invalid], [draft('Cmd+P'), reserved],
    [draft('Cmd+Shift+'), invalid], [draft('Cmd+Shift+2'), ['', duplicate('lens'), duplicate('clipShortcut')]],
    [draft('Cmd+Shift+3'), clear], [draft('Alt+ArrowDown'), clear],
  ]);
  // Every slot changes between calls, including at batch boundaries.
  measure('replace / 全部改写 / 全部改寫', issues, Array.from({ length: 8 }, (_, i) => [
    [0, 1, 2].map(offset => 'CommandOrControl+Shift+' + (i + offset)), clear,
  ]));
  measure('save / 保存前校验 / 儲存前檢查', forSave, [
    [draft('Shift+Cmd+Digit3'), draft('CommandOrControl+Shift+3')],
    [['option+keyA', ' ', 'Ctrl+Up'], ['Alt+A', '', 'Control+ArrowUp']],
    [['Shift+F24', ' cmd + Alt + 1 ', 'Ctrl+Numpad4'], ['Shift+F24', 'CommandOrControl+Alt+1', 'Control+Numpad4']],
    [['MediaPlayPause', 'Alt+Return', 'Ctrl+/'], ['MediaPlayPause', 'Alt+Enter', 'Control+Slash']],
  ]);
  measure('record / 录制 / 錄製', record, [
    [{ code: 'Digit1', metaKey: true, shiftKey: true }, 'CommandOrControl+Shift+1'],
    [{ code: 'KeyK', ctrlKey: true, altKey: true }, 'Control+Alt+K'],
    [{ code: 'F10' }, 'F10'], [{ key: ',', altKey: true }, 'Alt+Comma'],
  ]);
}
