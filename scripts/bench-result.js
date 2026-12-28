// The same event trace runs against a minimal DOM or two local, isolated browser pages.
const { readFileSync, writeFileSync } = require('node:fs');
const { start, read } = require('../tests/ui-harness.js');
const [js, css] = readFileSync(0, 'utf8').split('\0');
if (!js || !css) throw new Error('./scripts/bench-result.sh');
const old = file => file === 'main.js' ? js : css;
const [base, scenario, outputFile] = process.argv.slice(2);
const compare = scenario === 'initial' ? compareInitial : compareReturns;
const measureLookup = scenario === 'lookup';

async function compareInitial(before, after, label, warmup, samples) {
  const source = 'Rivers run. We cross the bridge. 简体與繁體。\n'.repeat(80);
  const chunk = 'A line of text. 一行译文。這是譯文。\n'.repeat(2);
  const check = (ok, step) => { if (!ok) throw new Error('Mismatch / 校验失败 / 驗證失敗 · ' + step); };
  async function sample(app, id) {
    const { view, result, tr, emit, frame, layout } = app;
    const start = performance.now();
    emit({ kind: 'source', mode: 'translate', text: source, id });
    layout();
    const build = performance.now() - start;
    check(view.textContent === source && view.children.length === 480, 'source');
    const original = Array.from(view.children);
    const highlight = id % 2 === 1;
    check(original[0].className === (highlight ? 'w' : 'w known'), 'initial');
    view.scrollTop = 48;
    app.words = highlight ? ['river'] : [];
    const refreshStart = performance.now();
    app.focus();
    // Also drain the promise adopted across the test VM / iframe boundary.
    for (let step = 0; step < 3; step++) await Promise.resolve();
    layout();
    const refresh = performance.now() - refreshStart;
    let replaced = 0;
    for (let i = 0; i < original.length; i++) {
      const span = view.children[i];
      if (span !== original[i]) replaced++;
      check(span.className === (i % 6 === 0 && highlight ? 'w known' : 'w'), 'highlight');
    }
    check(view.textContent === source, 'focus');
    emit({ kind: 'delta', id, text: chunk });
    check(tr.textContent === chunk, 'first');
    let scrollOK = true;
    const streamStart = performance.now();
    for (let i = 1; i <= 64; i++) {
      emit({ kind: 'delta', id, text: chunk });
      frame();
      // Read back after the write so a browser must resolve the scroll range.
      if (i >= 8) {
        const top = i % 2 ? 48 : 96;
        result.scrollTop = top;
        if (Math.abs(layout() - top) > 1) scrollOK = false;
      }
    }
    emit({ kind: 'done', id, ms: 1 });
    layout();
    const stream = performance.now() - streamStart;
    check(tr.textContent === chunk.repeat(65) && scrollOK && Math.abs(result.scrollTop - 96) <= 1, 'stream');
    return { build, refresh, stream, replaced, nodes: app.nodes() };
  }
  const rows = [[], []];
  for (let i = 1; i <= warmup + samples; i++) {
    for (const side of i % 2 ? [0, 1] : [1, 0]) {
      const row = await sample(side ? after : before, i);
      check(row.replaced === (side ? 0 : 480) && row.nodes === (side ? 1 : 65), 'nodes');
      if (side) check(Math.abs(after.view.scrollTop - 48) <= 1, 'source scroll');
      if (i > warmup) rows[side].push(row);
    }
  }
  return report(label, warmup, samples, rows, {
    build: 'Build / 首建 / 首次建立', refresh: 'Refresh / 刷新 / 重新整理',
    stream: 'Stream + scroll / 流式滚动 / 串流捲動',
  }, {
    replaced: 'Replaced words / 替换词节点 / 替換詞節點', nodes: 'Text nodes / 译文节点 / 譯文節點',
  });
}

async function compareReturns(before, after, label, warmup, samples) {
  const source = 'Rivers run. We cross the bridge. 简体與繁體。\n'.repeat(80);
  const translation = 'One line. 一行译文。這是譯文。\n'.repeat(60);
  const steps = measureLookup ? ['lookup', 'changed'] : ['lookup', 'changed', 'explain', 'edit'];
  const check = (ok, step) => { if (!ok) throw new Error('Mismatch / 校验失败 / 驗證失敗 · ' + step); };
  async function sample(app, round, current) {
    const { view, result, tr, emit, layout, document } = app;
    const back = document.getElementById('btn-back');
    const lookup = document.getElementById('lookup-view');
    const explain = document.getElementById('btn-explain');
    const edit = document.getElementById('btn-edit');
    const row = {};
    let id = 4 * round;
    function time(action) {
      const start = performance.now();
      action();
      layout();
      return performance.now() - start;
    }
    row.build = time(() => emit({ kind: 'source', mode: 'translate', text: source, id }));
    check(view.textContent === source && view.children.length === 480, 'build');
    emit({ kind: 'delta', id, text: translation });
    emit({ kind: 'done', id, ms: 1 });
    let known = round % 2 === 0;
    for (const step of steps) {
      const original = Array.from(view.children);
      const button = step === 'edit' ? edit : step === 'explain' ? explain : original[11];
      check(!button.disabled && original[0].className === (known ? 'w known' : 'w'), step);
      button.focus({ preventScroll: true });
      view.scrollTop = 48;
      result.scrollTop = 96;
      if (measureLookup && step === 'lookup') {
        layout();
        row.open = time(() => button.click());
      } else button.click();
      if (step !== 'edit') {
        emit({ kind: 'retranslating', id: ++id });
        const visible = view.hidden ? lookup : view;
        check(!back.hidden && !visible.hidden && visible.textContent === (step === 'explain' ? source : 'bridge'), step);
        if (measureLookup) {
          const kept = Array.from(view.children);
          row.detached = original.filter((word, i) => kept[i] !== word).length;
          check(row.detached === (current ? 0 : 480) && view.hidden === current, 'mounted');
          check(visible.scrollTop === 0 && result.scrollTop === 0, 'lookup scroll');
        }
      }
      if (step === 'changed') {
        known = !known;
        app.words = known ? ['river'] : [];
        app.focus();
        for (let i = 0; i < 3; i++) await Promise.resolve();
      }
      // Resolve the outgoing card's layout before timing only the return.
      layout();
      row[step] = time(() => (step === 'edit' ? edit : back).click());
      check(view.textContent === source && view.children.length === original.length &&
        tr.textContent === translation && back.hidden && !view.hidden, step);
      if (step !== 'edit') {
        check(Math.abs(view.scrollTop - 48) <= 1 && Math.abs(result.scrollTop - 96) <= 1, 'scroll');
        check(document.activeElement === (step === 'explain' ? explain : view.children[11]), 'focus');
      }
      let replaced = 0;
      const restored = Array.from(view.children);
      for (let i = 0; i < restored.length; i++) {
        if (restored[i] !== original[i]) replaced++;
        check(restored[i].className === (known && i % 6 === 0 ? 'w known' : 'w'), 'highlight');
      }
      check(replaced === (current || measureLookup ? 0 : 480), 'nodes');
      if (measureLookup) check(lookup.hidden && !lookup.textContent, 'lookup cleared');
      row.replaced = replaced;
    }
    if (measureLookup) row.trip = row.open + row.lookup;
    return row;
  }
  const rows = [[], []];
  for (let round = 1; round <= warmup + samples; round++) {
    for (const side of round % 2 ? [0, 1] : [1, 0]) {
      const row = await sample(side ? after : before, round, side === 1);
      if (round > warmup) rows[side].push(row);
    }
  }
  const common = {
    lookup: 'Back from lookup / 查词返回 / 查詞返回',
    changed: 'Back after word list change / 词表变化后返回 / 詞表變更後返回',
  };
  const build = 'Build / 首建 / 首次建立';
  if (measureLookup) return report(label, warmup, samples, rows, {
    build,
    open: 'Open lookup / 进入查词 / 進入查詞',
    ...common,
    trip: 'Open + back / 查词往返 / 查詞往返',
  }, { detached: 'Detached words / 移出原文词节点 / 移出原文詞節點' });
  return report(label, warmup, samples, rows, {
    build, ...common,
    explain: 'Back from explanation / 讲解返回 / 講解返回',
    edit: 'Close unchanged editor / 未改退出编辑 / 未修改結束編輯',
  }, { replaced: 'Replaced words per return / 每次返回替换词节点 / 每次返回替換詞節點' });
}

function report(label, warmup, samples, rows, timings, counts) {
  const stats = (list, key) => {
    const data = list.map(r => r[key]).sort((a, b) => a - b);
    return [0.5, 0.95].map(p => (1000 * data[Math.ceil(p * data.length) - 1]).toFixed(2)).join('/');
  };
  return [label + ' · ' + warmup + ' + ' + samples + ' · µs p50/p95 · baseline → current / 基线 → 当前 / 基線 → 目前',
    ...Object.keys(timings).map(k => timings[k] + '  ' + rows.map(r => stats(r, k)).join(' → ')),
    ...Object.keys(counts).map(k => counts[k] + '  ' + rows.map(r => r[0][k]).join(' → ')),
  ].join('\n');
}

async function mock(script) {
  const app = { words: [] };
  const main = await start('index', {}, {
    lexicon_words: () => app.words,
    window_focus_snapshot: () => ({ revision: app.words.length, words: app.words, due: 0 }),
  }, undefined, script);
  // Avoid charging every word for the test harness's unrelated form and event machinery.
  const create = main.document.createElement;
  class Word {
    focus() { main.document.activeElement = this; this.onfocus(); }
    click() { this.onclick(); }
    setAttribute(name, value) { this[name] = value; }
    get classList() { return this; }
    toggle(name, on) { this.className = on ? 'w ' + name : 'w'; }
  }
  main.document.createElement = tag => tag === 'span' ? new Word() : create(tag);
  const tr = main.id('translation'), result = main.id('result');
  const append = tr.append.bind(tr);
  let nodes = 0;
  tr.append = text => { nodes++; append(text); };
  return Object.assign(app, {
    document: main.document, view: main.id('source-view'), result, tr,
    emit(event) {
      if (event.kind === 'source') nodes = 0;
      main.emit('glance', event);
    },
    frame: main.renderFrame, focus: () => main.window.dispatchEvent({ type: 'focus' }),
    nodes: () => nodes, layout: () => result.scrollTop,
  });
}

// Optional standalone HTML. No service, user configuration or browser automation required.
function installMock() {
  const handlers = {}, frames = [];
  const app = window.bench = { words: [] };
  window.requestAnimationFrame = cb => frames.push(cb);
  window.__TAURI__ = {
    event: { listen: async (name, cb) => { handlers[name] = cb; } },
    core: { invoke: async name => {
      if (name === 'window_startup_status') return { pinned: false, hotkey_errors: [] };
      if (name === 'window_focus_snapshot') return { revision: app.words.length, words: app.words, due: 0 };
      return name === 'lexicon_words' ? app.words : name === 'get_config' ? {} : 0;
    } },
  };
  const result = document.getElementById('result');
  const tr = document.getElementById('translation');
  Object.assign(app, {
    document, view: document.getElementById('source-view'), result, tr,
    emit: payload => handlers.glance({ payload }),
    frame: () => frames.splice(0).forEach(cb => cb()),
    focus: () => window.dispatchEvent(new Event('focus')),
    nodes: () => tr.childNodes.length, layout: () => result.scrollTop,
  });
}

async function browser(pages) {
  const apps = [];
  for (const page of pages) {
    const frame = document.createElement('iframe');
    frame.width = 460;
    frame.height = 420;
    const loaded = new Promise(done => { frame.onload = done; });
    frame.srcdoc = page;
    document.body.append(frame);
    await loaded;
    apps.push(frame.contentWindow.bench);
  }
  return compare(apps[0], apps[1], base + ' · DOM + layout / 布局 / 佈局', 5, 31);
}

function page(version) {
  const script = code => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
  return read('index.html')
    .replace('<link rel="stylesheet" href="style.css" />', () => '<style>' + version('style.css') + '</style>')
    .replace(/<script src="([^"]+)"><\/script>/g, (_, file) => file === 'main.js'
      ? script('(' + installMock + ')()') + script(version(file)) : script(read(file)));
}

async function run() {
  if (outputFile) {
    const pages = JSON.stringify([page(old), page(read)]).replace(/</g, '\\u003c');
    const html = '<!doctype html><meta charset="utf-8"><title>Glance</title><pre id="stats"></pre>' +
      '<script>const output = document.getElementById("stats");const base = ' + JSON.stringify(base) +
      ';const measureLookup = ' + measureLookup + ';const compare = ' + compare + ';\n' + report + '\n(' + browser + ')(' + pages + ').then(text => output.textContent = text,' +
      'error => output.textContent = String(error))</script>';
    writeFileSync(outputFile, html, { flag: 'wx' });
    return;
  }
  const before = await mock(old('main.js'));
  const after = await mock(read('main.js'));
  console.log(await compare(before, after, base + ' · JS · mock DOM / 模拟 / 模擬', 20, 101));
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
