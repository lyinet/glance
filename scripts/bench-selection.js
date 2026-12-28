// Replay the same synthetic pointer events in both selectors. No real displays or IPC.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { start, flush } = require('../tests/ui-harness.js');
const [geometry, selector] = readFileSync(0, 'utf8').split('\0');
const before = { 'lib/selection.js': geometry, 'selector.js': selector };
const warmup = 10, samples = 51, frames = 16;
const primary = {
  revision: 1, monitor_count: 2, width: 1440, height: 900,
  scale: 2, min_width: 24, min_height: 12,
};
const cases = [
  { name: '2×', moves: 1, screen: primary },
  { name: 'Tab 1×', moves: 4, screen: { width: 1920, height: 1080, scale: 1 } },
  { name: 'Tab 1.5×', moves: 8, screen: { width: 1920, height: 1080, scale: 1.5 }, zoom: 1.5 },
  { name: 'Tab 2× ↘', moves: 8, screen: { width: 1280, height: 720, scale: 2 }, clip: true },
  { name: 'Tab 1.5× · 微移', moves: 8, screen: { width: 1920, height: 1080, scale: 1.5 }, zoom: 1.5, micro: true },
];

function pointer(type, clientX, clientY) {
  return { type, clientX, clientY, button: 0, pointerId: 1 };
}

async function fixture({ screen, zoom = 1 }, scripts) {
  const sent = [];
  const ui = await start('selector', {}, {
    lens_selector_meta: () => primary,
    lens_selector_next_monitor: ({ revision }) => {
      assert.equal(revision, 1);
      return { ...primary, ...screen, revision: 2 };
    },
    lens_region_selected: r => { sent.push({ ...r }); return true; },
  }, undefined, scripts);
  const fire = ui.window.dispatchEvent;
  if (screen !== primary) {
    fire({ type: 'keydown', key: 'Tab', preventDefault() {} });
    await flush();
    ui.window.innerWidth = screen.width / zoom;
    ui.window.innerHeight = screen.height / zoom;
    ui.renderFrame();
    await flush();
  }
  fire(pointer('pointerdown', 500, 300));
  const size = ui.id('size'), box = ui.id('box');
  return {
    frame(events) {
      for (const e of events) fire(e);
      ui.renderFrame();
    },
    snapshot() {
      const { display, left, top, width, height } = box.style;
      return [display, left, top, width, height, size.textContent,
        size.style.top, size.style.left, size.style.right];
    },
    countLabels() {
      let writes = 0;
      const { get, set } = Object.getOwnPropertyDescriptor(size, 'textContent');
      Object.defineProperty(size, 'textContent', {
        get, set(text) { writes++; set.call(this, text); },
      });
      return () => writes;
    },
    release() {
      fire(pointer('pointermove', 750, 550));
      fire(pointer('pointerup', 200, 240));
      ui.renderFrame();
      assert.deepEqual(sent, [{
        revision: screen === primary ? 1 : 2, x: 200 * zoom, y: 240 * zoom,
        w: 300 * zoom, h: 60 * zoom,
      }]);
      return this.snapshot();
    },
  };
}

async function compare(config) {
  const { name, moves, clip } = config;
  const events = Array.from({ length: frames }, (_, i) =>
    Array.from({ length: moves }, (_, j) => {
      const t = i + (j + 1) / moves;
      return clip ? pointer('pointermove', 1300 + t, 740 + t)
        : config.micro ? pointer('pointermove', 500 + t / 100, 300 + t / 100)
        : pointer('pointermove', 450 - t * 20, 280 - t * 5);
    }));
  const old = await fixture(config, before);
  const current = await fixture(config);
  const a = [], b = [];
  function time(page, results, i) {
    const t = process.hrtime.bigint();
    for (const group of events) page.frame(group);
    const ns = Number(process.hrtime.bigint() - t);
    if (i >= warmup) results.push(ns / frames / 1000);
  }
  for (let i = 0; i < warmup + samples; i++) {
    if (i % 2 === 0) time(old, a, i);
    time(current, b, i);
    if (i % 2 !== 0) time(old, a, i);
  }
  // Count writes only on the untimed replay, with the clipped edge already reached.
  const was = old.countLabels(), now = current.countLabels();
  for (const group of events) {
    old.frame(group);
    current.frame(group);
    assert.deepEqual(current.snapshot(), old.snapshot());
  }
  assert.equal(now(), clip || config.micro ? 0 : frames);
  const writes = was() + ' → ' + now();
  assert.deepEqual(current.release(), old.release());
  const stats = times => {
    times.sort((x, y) => x - y);
    return [0.5, 0.95].map(p => times[Math.ceil(samples * p) - 1].toFixed(2)).join('/');
  };
  console.log(name, '|', moves, '|', stats(a), '|', stats(b), '|', writes);
}

async function main() {
  assert.ok(geometry && selector);
  console.log(process.argv[2], '→ working tree / 工作区 / 工作區 |', process.version);
  console.log('51 × 16 · p50/p95 µs/frame / 每帧 / 每幀');
  console.log('Display / 屏幕 / 螢幕 | Moves/frame / 每帧移动 / 每幀移動 | A | B | Label writes / 标签写入 / 標籤寫入');
  for (const config of cases) await compare(config);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
