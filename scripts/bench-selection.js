// Replay the same synthetic pointer events in both selectors. No real displays or IPC.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInContext } = require('node:vm');
const { start, flush, read } = require('../tests/ui-harness.js');
const [base, ...args] = process.argv.slice(2);
const summary = base === '--summary';
const swap = args[0] === '--reverse';
if (swap) args.shift();
const modeRounds = new Map([['--nine', 9], ['--ten', 10], ['--eleven', 11], ['--twelve', 12]]).get(args[0]);
if (modeRounds) args.shift();
const roundCount = modeRounds || (summary ? 9 : 1);
const multi = roundCount > 1;
const localOnly = summary || base === '--self';
// From round eleven on, also isolate the global lookup on each new frame.
const localBindings = 'Math, Number, Object, String, window' +
  (roundCount >= 11 ? ', requestAnimationFrame' : '');
if (args.length || (localOnly ? swap : !/^[0-9a-f]{7,40}$/i.test(base))) {
  console.error('Usage / 用法 / 用法  ./scripts/bench-selection.sh [--compare [--reverse] [COMMIT] | --self | (--nine | --ten | --eleven | --twelve) [--self | [--reverse] [COMMIT]]]');
  process.exit(2);
}
const working = { 'lib/selection.js': read('lib/selection.js'), 'selector.js': read('selector.js') };
let before = working;
if (!localOnly) {
  const [geometry, selector] = readFileSync(0, 'utf8').split('\0');
  assert.ok(geometry && selector);
  before = { 'lib/selection.js': geometry, 'selector.js': selector };
}
// Allow the busy clipped path to warm up in each new VM before sampling.
const warmup = 96, samples = 50, frames = 16;
const primary = {
  revision: 1, monitor_count: 2, width: 1440, height: 900,
  scale: 2, min_width: 24, min_height: 12,
};
const cases = [
  { name: '2×', moves: 1, screen: primary },
  { name: 'Tab 1×', moves: 4, screen: { width: 1920, height: 1080, scale: 1 } },
  { name: 'Tab 1.5×', moves: 8, screen: { width: 1920, height: 1080, scale: 1.5 }, zoom: 1.5 },
  { name: 'Tab 2× ↘', moves: 8, screen: { width: 1280, height: 720, scale: 2 }, clip: true },
  { name: 'Tab 1.5× · Δ<1', moves: 8, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, micro: true, lang: 'zh-CN' },
  { name: 'Tab 1× · ↔', moves: 4, screen: { width: 1920, height: 1080, scale: 1 },
    horizontal: true, lang: 'zh-TW' },
  { name: 'Tab 1.5× · ↘↖', moves: 8, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, reentry: true },
  { name: 'Tab 1.5× · ←Δ', moves: 1, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, reverseJitter: true, lang: 'zh-TW' },
  { name: 'Tab 1.5× · ↘↖+', moves: 4, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, drift: true, lang: 'zh-CN' },
];
if (multi) cases.push({ name: 'Tab 1.5× · 24×12', moves: 8,
  screen: { width: 1920, height: 1080, scale: 1.5 }, zoom: 1.5, minimum: true });
if (roundCount >= 10) cases.push(
  { name: 'Tab 1.5× · ↖↘', moves: 4, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, corners: true, lang: 'zh-TW' },
  { name: 'Tab 1.5× · ↓', moves: 4, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, slide: true },
);
if (roundCount >= 11) cases.push(
  { name: 'Tab 1× · ↕', moves: 4, screen: { width: 1920, height: 1080, scale: 1 },
    vertical: true, lang: 'zh-CN' },
  { name: 'Tab 1.5× · ↔', moves: 4, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, horizontal: true, lang: 'zh-TW' },
);
if (roundCount >= 12) cases.push(
  { name: 'Tab 1× · ↪', moves: 2, screen: { width: 1920, height: 1080, scale: 1 },
    returnToBox: true },
  { name: 'Tab 1.5× · ↪ 24×12', moves: 4, screen: { width: 1920, height: 1080, scale: 1.5 },
    zoom: 1.5, returnToBox: true, minimum: true, lang: 'zh-CN' },
);

function pointer(type, clientX, clientY) {
  return { type, clientX, clientY, button: 0, pointerId: 1 };
}

async function fixture({ screen, zoom = 1, lang = 'en', minimum }, scripts, control) {
  // Keep top-level selector functions local on both sides in the control.
  // Node vm global lookups can otherwise dominate short pointer handlers.
  if (control) scripts = { ...scripts, 'selector.js': '(function () {\n' + scripts['selector.js'] + '\n})();' };
  const sent = [];
  const ui = await start('selector', { ui_lang: lang }, {
    lens_selector_meta: () => primary,
    lens_selector_next_monitor: ({ revision }) => {
      assert.equal(revision, 1);
      return { ...primary, ...screen, revision: 2 };
    },
    lens_region_selected: r => { sent.push({ ...r }); return true; },
  }, undefined, scripts);
  // vm contexts charge extra for global property lookups. Run a second pair
  // with identical lexical bindings on both sides to isolate that effect.
  if (control) runInContext(`const { ${localBindings} } = globalThis;`, ui.window);
  const fire = ui.window.dispatchEvent;
  if (screen !== primary) {
    fire({ type: 'keydown', key: 'Tab', preventDefault() {} });
    await flush();
    ui.window.innerWidth = screen.width / zoom;
    ui.window.innerHeight = screen.height / zoom;
    ui.renderFrame();
    await flush();
  }
  assert.equal(ui.locale(), lang);
  fire(pointer('pointerdown', 500, 300));
  const size = ui.id('size'), box = ui.id('box');
  // Inspect the live styles directly so snapshots do not count as selector reads.
  const boxStyle = box.style, sizeStyle = size.style;
  return {
    frame(events) {
      for (const e of events) fire(e);
      ui.renderFrame();
    },
    snapshot() {
      const { display, left, top, width, height } = boxStyle;
      return [display, left, top, width, height, size.textContent,
        sizeStyle.top, sizeStyle.left, sizeStyle.right];
    },
    language(lang) {
      ui.emit('ui-language', lang);
      assert.equal(ui.locale(), lang);
      return this.snapshot();
    },
    countPreview() {
      // Count at the queue, including functions bound before replay.
      const start = ui.frameRequests();
      const counts = {
        writes: 0, viewport: 0, styles: 0,
        get requests() { return ui.frameRequests() - start; },
      };
      for (const node of [box, size]) {
        const style = node.style;
        Object.defineProperty(node, 'style', {
          get() { counts.styles++; return style; },
        });
      }
      for (const name of ['innerWidth', 'innerHeight']) {
        const value = ui.window[name];
        Object.defineProperty(ui.window, name, {
          get() { counts.viewport++; return value; },
        });
      }
      const { get, set } = Object.getOwnPropertyDescriptor(size, 'textContent');
      Object.defineProperty(size, 'textContent', {
        get, set(text) { counts.writes++; set.call(this, text); },
      });
      return counts;
    },
    release() {
      fire(pointer('pointermove', 750, 550));
      if (minimum) {
        // The last move reached both minima. Release just below one of them.
        fire(pointer('pointerup', 484, 292.01));
        ui.renderFrame();
        assert.deepEqual(sent, []);
        assert.equal(boxStyle.display, 'none');
        return this.snapshot();
      }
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

// Instrument only the replay. The timed events above use plain numeric fields.
function countReads() {
  let reads = 0;
  return {
    track: ({ clientX, clientY, ...event }) => ({
      ...event,
      get clientX() { reads++; return clientX; },
      get clientY() { reads++; return clientY; },
    }),
    total: () => reads,
  };
}

function trajectory(config) {
  const { moves, clip } = config;
  return Array.from({ length: frames }, (_, i) =>
    Array.from({ length: moves }, (_, j) => {
      const t = i + (j + 1) / moves;
      // Alternating clipped corners repeat two sizes. Sliding along one
      // edge repeats only the width and must still update the height.
      if (config.corners) return i % 2 ? pointer('pointermove', 1280 + t, 720 + t)
        : pointer('pointermove', -t, -t);
      if (config.slide) return pointer('pointermove', 1280 + t, 360 + 10 * t);
      // Queue a frame outside the painted box, then end inside it at a
      // different sub-point position. At 1.5× also cross the raw minima.
      if (config.returnToBox) {
        const d = j === 0 ? -0.25 : ((i + moves - j) % 8) / 16;
        return config.minimum ? pointer('pointermove', 484 + d, 292 + d)
          : pointer('pointermove', 564 - d, 332 - d);
      }
      // Both axes cross the raw minima inside a single rounded rectangle.
      if (config.minimum) return pointer('pointermove', 484 + ((j + 1) % 4) / 8,
        292 + ((i + 1) * (j + 1) % 8) / 16);
      // Alternate 24 and 25 pt bounds. Jitter within the 24 pt box takes
      // the raw width just below the minimum while preserving the preview.
      if (config.reverseJitter) {
        const width = (i % 8 < 4 ? 24 : 25) - (i % 4) / 8;
        return pointer('pointermove', 500 - width / config.zoom, 300 - 12 / config.zoom);
      }
      // Hold the bottom-right corner for four frames, then pause just inside.
      if (config.reentry) return i % 8 < 4 ? pointer('pointermove', 1280 + t, 720 + t)
        : pointer('pointermove', 1279.25, 719.25);
      // Only the clipped corner repeats. Every return lands farther inside.
      if (config.drift) return i % 2 === 0 ? pointer('pointermove', 1280 + t, 720 + t)
        : pointer('pointermove', 1279 - t, 719 - t / 2);
      if (config.vertical) return pointer('pointermove', 440, 140 + t * 20);
      return clip ? pointer('pointermove', 1300 + t, 740 + t)
        : config.micro ? pointer('pointermove', 500 + t / 100, 300 + t / 100)
        : config.horizontal ? pointer('pointermove', 340 + t * 20, 240)
        : pointer('pointermove', 450 - t * 20, 280 - t * 5);
    }));
}

function verify(config, events, old, current) {
  // Instrument only the untimed replay, starting at the end of the previous batch.
  const was = old.countPreview(), now = current.countPreview();
  const oldReads = countReads(), newReads = countReads();
  for (const group of events) {
    old.frame(group.map(oldReads.track));
    current.frame(group.map(newReads.track));
    assert.deepEqual(current.snapshot(), old.snapshot());
  }
  assert.equal(newReads.total(), 2 * config.moves * frames);
  const changes = config.clip || config.micro || config.minimum || config.returnToBox ? 0
    : config.reentry || config.reverseJitter ? frames / 4 : frames;
  assert.equal(now.writes, changes);
  assert.equal(now.requests, config.returnToBox ? frames : changes);
  assert.equal(now.viewport, 0);
  assert.equal(now.styles, 0);
  if (base === '--self') {
    assert.deepEqual(now, was);
    assert.equal(newReads.total(), oldReads.total());
  }
  const change = (a, b) => swap ? b + ' → ' + a : a + ' → ' + b;
  const counts = {
    writes: change(was.writes, now.writes), reads: change(oldReads.total(), newReads.total()),
    requests: change(was.requests, now.requests), viewport: change(was.viewport, now.viewport),
    styles: change(was.styles, now.styles),
  };
  for (const lang of ['zh-CN', 'zh-TW', 'en']) {
    assert.deepEqual(current.language(lang), old.language(lang));
  }
  assert.deepEqual(current.release(), old.release());
  return counts;
}

async function compare(config, events, control) {
  const a = [], b = [];
  function time(page, results, i) {
    const t = process.hrtime.bigint();
    for (const group of events) page.frame(group);
    const ns = Number(process.hrtime.bigint() - t);
    if (i >= warmup) results.push(ns / frames / 1000);
  }
  // Swap creation order as well as alternating which selector runs first.
  const [left, right] = swap ? [working, before] : [before, working];
  let counts;
  for (const reverse of [false, true]) {
    const first = await fixture(config, reverse ? right : left, control);
    const second = await fixture(config, reverse ? left : right, control);
    const [pageA, pageB] = reverse ? [second, first] : [first, second];
    for (let i = 0; i < warmup + samples; i++) {
      if (i % 2 === 0) time(pageA, a, i);
      time(pageB, b, i);
      if (i % 2 !== 0) time(pageA, a, i);
    }
    // Keep the stricter assertions on the working tree in both directions.
    const replay = swap ? verify(config, events, pageB, pageA) : verify(config, events, pageA, pageB);
    if (counts) assert.deepEqual(replay, counts);
    counts = replay;
  }
  const stats = times => {
    times.sort((x, y) => x - y);
    return [0.5, 0.95].map(p => times[Math.ceil(times.length * p) - 1]);
  };
  return { times: [stats(a), stats(b)], ...counts };
}

function header(label) {
  console.log(label, '|', process.version);
  console.log(`Warm-up / 预热 / 暖機  ${warmup} · 2 × ${samples} × ${frames} · p50/p95 µs/frame / 每帧 / 每幀`);
  console.log(`* Local selector functions / 选区函数使用局部作用域 / 選區函式使用區域作用域 · ${localBindings} bound locally / 局部绑定 / 區域綁定`);
  if (multi) console.log(`Medians and strict wins / 中位数与严格胜次 / 中位數與嚴格勝次 · ×${roundCount} · p50/p95`);
  console.log('Display / 屏幕 / 螢幕 | Moves/frame / 每帧移动 / 每幀移動 | A | B | A* | B* | ' +
    (multi ? 'B<A | B*<A* | ' : '') +
    'Label writes / 标签写入 / 標籤寫入 | XY reads / 坐标读取 / 座標讀取 | Frame requests / 帧请求 / 影格請求 | Viewport reads / 视口读取 / 視窗讀取 | Style reads / 样式读取 / 樣式讀取');
}

function printRow({ name, moves, times, counts }, wins = []) {
  const format = pair => pair.map(value => value.toFixed(multi ? 3 : 2)).join('/');
  console.log([name, moves, ...times.map(format), ...wins, ...counts].join(' | '));
}

function summarize() {
  const rounds = readFileSync(0, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rounds.length, roundCount);
  const { label, rows } = rounds[0];
  assert.ok(typeof label === 'string' && label.length);
  for (const round of rounds) {
    assert.equal(round.label, label);
    assert.equal(round.rows.length, cases.length);
    for (const [i, row] of round.rows.entries()) {
      assert.equal(row.name, cases[i].name);
      assert.equal(row.moves, cases[i].moves);
      assert.equal(row.counts.length, 5);
      assert.ok(row.counts.every(count => /^\d+ → \d+$/.test(count)));
      assert.deepEqual(row.counts, rows[i].counts);
      assert.equal(row.times.length, 4);
      for (const pair of row.times) {
        assert.equal(pair.length, 2);
        assert.ok(pair.every(Number.isFinite) && pair[0] >= 0 && pair[0] <= pair[1]);
      }
    }
  }
  header(label);
  for (const [i, row] of rows.entries()) {
    const samples = rounds.map(round => round.rows[i].times);
    const times = row.times.map((pair, c) => pair.map((_, p) => {
      const sorted = samples.map(s => s[c][p]).sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }));
    // Use unrounded values in the printed column order, including --reverse.
    const wins = [0, 2].map(c => [0, 1].map(p =>
      samples.filter(s => s[c + 1][p] < s[c][p]).length).join('/'));
    printRow({ ...row, times }, wins);
  }
}

async function main() {
  const tree = 'working tree / 工作区 / 工作區';
  const label = swap ? tree + ' → ' + base : (base === '--self' ? 'A/A' : base) + ' → ' + tree;
  const rows = [];
  if (!multi) header(label);
  for (const config of cases) {
    const events = trajectory(config);
    const raw = await compare(config, events, false);
    const control = await compare(config, events, true);
    assert.equal(raw.writes, control.writes);
    assert.equal(raw.reads, control.reads);
    assert.equal(raw.requests, control.requests);
    assert.equal(raw.viewport, control.viewport);
    assert.equal(raw.styles, control.styles);
    const row = { name: config.name, moves: config.moves, times: [...raw.times, ...control.times],
      counts: [raw.writes, raw.reads, raw.requests, raw.viewport, raw.styles] };
    if (multi) rows.push(row);
    else printRow(row);
  }
  if (multi) console.log(JSON.stringify({ label, rows }));
}
if (summary) summarize();
else main().catch(error => { console.error(error); process.exitCode = 1; });
