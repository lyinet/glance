// Exercise the actual three-slot validator without loading the application.
const assert = require('node:assert/strict');
const { hotkeyIssues } = require('../ui/lib/helpers.js');
const batch = 128;
const samples = 101;
const clock = process.hrtime.bigint;
console.log('JS · validation / 校验 / 檢查 · µs/check · p50/p95');
for (const [name, last, expected] of [
  ['valid / 有效 / 有效', 'CommandOrControl+Shift+3', [false, false, false]],
  ['alias / 别名重复 / 別名重複', 'shift+cmd+digit1', [true, false, true]],
  ['local / 窗口冲突 / 視窗衝突', 'Command+P', [false, false, true]],
]) {
  const keys = ['CommandOrControl+Shift+1', 'CommandOrControl+Shift+2', last];
  const outputs = Array(batch);
  const times = [];
  for (let round = -10; round < samples; round++) {
    const start = clock();
    for (let i = 0; i < batch; i++) outputs[i] = hotkeyIssues(keys);
    const us = Number(clock() - start) / batch / 1000;
    for (const output of outputs) assert.deepEqual(output.map(Boolean), expected);
    if (round >= 0) times.push(us);
  }
  times.sort((a, b) => a - b);
  const p = fraction => times[Math.ceil(fraction * times.length) - 1].toFixed(2);
  console.log(name, p(0.5) + '/' + p(0.95));
}
