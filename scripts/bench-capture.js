// Offline comparison of the actual source handler, with a minimal DOM and manual frames.
// No screen, Vision, translation, network, frame wait or browser layout in these timings.
const { readFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const { start } = require('../tests/ui-harness.js');

const base = process.argv[2];
const baseline = readFileSync(0, 'utf8');
if (!base || !baseline) throw new Error('Run ./scripts/bench-capture.sh');
const samples = 101;

async function runner(script) {
  const main = await start('index', {}, {
    lexicon_words: () => ['river'],
    window_focus_snapshot: () => ({ revision: 1, words: ['river'], due: 0 }),
  }, undefined, script);
  const create = main.document.createElement;
  let spans = 0, id = 0;
  main.document.createElement = tag => {
    // The handler writes fields on spans. Avoid timing unrelated mock form controls.
    if (tag === 'span') { spans++; return { setAttribute(name, value) { this[name] = value; } }; }
    return create(tag);
  };
  const view = main.id('source-view');
  return text => {
    main.emit('glance', { kind: 'recognizing', id: ++id });
    const source = { kind: 'source', id, text, mode: 'translate', ocrMs: 25, app: 'Example' };
    spans = 0;
    const start = performance.now();
    main.emit('glance', source);
    main.renderFrame();
    const ready = performance.now();
    const first = view.textContent;
    main.renderFrame();
    const done = performance.now();
    if (first !== text || view.textContent !== text || main.id('source').value !== text) {
      throw new Error('Source mismatch');
    }
    return { ready: (ready - start) * 1000, full: (done - start) * 1000, spans };
  };
}

function stats(rows, field) {
  const sorted = rows.map(row => row[field]).sort((a, b) => a - b);
  return [0.5, 0.95].map(p => sorted[Math.ceil(sorted.length * p) - 1].toFixed(1)).join('/');
}

(async () => {
  const old = await runner(baseline);
  const current = await runner();
  const warmup = 'Across the river. 简体中文與繁體中文。\n'.repeat(32);
  for (let i = 0; i < 64; i++) { old(warmup); current(warmup); }
  console.log(base.slice(0, 12) + ' -> working tree | ' + process.version + ' | ' + samples +
    ' alternating pairs | synthetic source handler, mock DOM | p50/p95 us');
  console.log('case        first frame JS (old -> new)       through word markup JS (old -> new)');
  for (const [name, text] of [
    ['short', 'The river flows.'],
    ['mixed', 'A river flows. 简体中文與繁體中文。\n'.repeat(32)],
    ['dense', 'Across the river we found a tree.\n'.repeat(240)],
    ['CJK', '简体中文與繁體中文。\n'.repeat(240)],
  ]) {
    const before = [], after = [];
    for (let i = -64; i < samples; i++) {
      let a, b;
      if (i % 2) { b = current(text); a = old(text); }
      else { a = old(text); b = current(text); }
      if (a.spans !== b.spans) throw new Error('Word count mismatch in ' + name);
      if (i >= 0) { before.push(a); after.push(b); }
    }
    const pair = field => stats(before, field) + ' -> ' + stats(after, field);
    console.log(name.padEnd(12) + pair('ready').padEnd(38) + pair('full'));
  }
})();
