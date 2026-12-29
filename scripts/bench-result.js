// The same event trace runs against a minimal DOM or two local, isolated browser pages.
const { readFileSync, writeFileSync } = require('node:fs');
const { start, read } = require('../tests/ui-harness.js');
const [js, css, helpers] = readFileSync(0, 'utf8').split('\0');
const [base, scenario, outputFile] = process.argv.slice(2);
const sameCard = scenario === 'revisit' || scenario === 'collect' || scenario === 'snapshot';
if (!js || !css || ((sameCard || scenario === 'highlights' || scenario === 'tail') && !helpers)) throw new Error('./scripts/bench-result.sh');
const baseline = { 'main.js': js, 'lib/helpers.js': helpers };
const old = file => file === 'style.css' ? css : baseline[file] ?? read(file);
const compare = scenario === 'initial' ? compareInitial : compareReturns;

async function measure(before, after, label, warmup, samples, mirror) {
  if (scenario !== 'tail' && !sameCard) return compare(before, after, label, warmup, samples);
  if (sameCard) label += ' · Same card / 同卡复查 / 同卡複查';
  const run = (name, varied) => compare(before, after, label + ' · ' + name, warmup, samples, varied, mirror);
  const repeated = await run('6 spellings / 6 种拼写 / 6 種拼寫', false);
  const varied = await run('240 spellings / 240 种拼写 / 240 種拼寫', true);
  return repeated + '\n' + varied;
}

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

async function compareReturns(before, after, label, warmup, samples, varied = scenario === 'highlights', mirror) {
  const snapshot = scenario === 'snapshot';
  const collect = scenario === 'collect' || snapshot;
  const tail = scenario === 'tail' || sameCard;
  const measureLookup = tail || varied || scenario === 'lookup';
  const index = tail ? 479 : 11;
  let context = 'We cross the bridge?!';
  let source = 'Rivers run. We cross the bridge. 简体與繁體。\n'.repeat(80);
  // The first word is known in list 1 only. A varied card starts with list 1,
  // switches to 0 while visible, then switches back to 1 during lookup.
  const lists = [[], []];
  if (varied) {
    const lines = [];
    const words = ['rivers', 'running', 'studies', 'baked', 'quickly', 'fastest', 'foxes', 'green'];
    for (let i = 0; i < 30; i++) {
      const prefix = String.fromCharCode(65 + Math.floor(i / 26), 97 + i % 26);
      const stem = prefix.toLowerCase();
      lines.push(words.map(word => prefix + word).join(' ') + '. 简体與繁體。\n');
      lists[1].push(stem + 'river', stem + 'run', stem + 'green');
      lists[0].push(stem + 'study', stem + 'bake');
    }
    source = lines.join('').repeat(2);
    context = lines.at(-1).split('.')[0] + '?!';
  } else lists[1].push('river');
  // Start each collection with a nonempty list that misses the last word.
  if (collect && !varied) lists[0].push('run');
  // Focus returns the same complete list in both cases, with the last word first.
  if (snapshot) lists[1] = [varied ? lists[1].at(-1) : 'bridge', ...lists[0]];
  if (tail) {
    // A lookup of the first occurrence must not pass as a lookup of the last.
    const end = source.lastIndexOf('.');
    source = source.slice(0, end) + '?!' + source.slice(end + 1);
  }
  function expected(i, known) {
    if (collect) {
      if ((index - i) % (varied ? 240 : 6) === 0) return known ? 'w known' : 'w';
      if (!varied) return i % 6 === 1 ? 'w known' : 'w';
      known = false;
    }
    if (!varied) return known && i % 6 === 0 ? 'w known' : 'w';
    const slot = i % 8;
    const hit = known ? slot < 2 || slot === 7 : slot === 2 || slot === 3;
    return hit ? 'w known' : 'w';
  }
  async function refresh(app, known) {
    app.words = lists[Number(known)];
    app.focus();
    for (let i = 0; i < 3; i++) await Promise.resolve();
  }
  const translation = 'One line. 一行译文。這是譯文。\n'.repeat(60);
  const steps = measureLookup ? ['lookup', 'changed'] : ['lookup', 'changed', 'explain', 'edit'];
  if (snapshot) steps.push('remote');
  const check = (ok, step) => { if (!ok) throw new Error('Mismatch / 校验失败 / 驗證失敗 · ' + step); };
  async function sample(app, round, current) {
    const { view, result, tr, emit, layout, document } = app;
    const back = document.getElementById('btn-back');
    const lookup = document.getElementById('lookup-view');
    const explain = document.getElementById('btn-explain');
    const edit = document.getElementById('btn-edit');
    const row = {};
    // The two tail samples reuse pages that reject older stream IDs.
    let id = 4 * (round + (tail && varied ? warmup + samples : 0));
    function time(action) {
      const start = performance.now();
      action();
      layout();
      return performance.now() - start;
    }
    // Revisit the same mounted card, including across the warm-up boundary.
    if (collect) await refresh(app, false);
    const build = !sameCard || round === 1;
    if (build) {
      row.build = time(() => emit({ kind: 'source', mode: 'translate', text: source, id }));
      check(view.textContent === source && view.children.length === 480, 'build');
    }
    let known = !collect && (varied || round % 2 === 0);
    if (varied && !collect) {
      const original = Array.from(view.children);
      check(original.every((word, i) => word.className === expected(i, known)), 'initial highlights');
      view.scrollTop = 48;
      layout();
      known = false;
      const start = performance.now();
      await refresh(app, known);
      layout();
      row.refresh = performance.now() - start;
      check(view.children.length === original.length && Array.from(view.children).every((word, i) =>
        word === original[i] && word.className === expected(i, known)), 'refresh');
      check(Math.abs(view.scrollTop - 48) <= 1, 'refresh scroll');
    }
    if (build) {
      emit({ kind: 'delta', id, text: translation });
      emit({ kind: 'done', id, ms: 1 });
    }
    for (const step of steps) {
      const original = Array.from(view.children);
      if (step === 'remote') {
        // Undo the local collection. Now only the focus snapshot adds the word.
        known = false;
        await refresh(app, known);
        check(original.every((word, i) => word.className === expected(i, known)), 'reset');
      }
      const button = step === 'edit' ? edit : step === 'explain' ? explain : original[index];
      const lookupText = varied ? original[index].textContent : 'bridge';
      const requests = app.requests;
      check(!button.disabled && original[0].className === expected(0, known), step);
      button.focus({ preventScroll: true });
      view.scrollTop = 48;
      result.scrollTop = 96;
      if (measureLookup && step === 'lookup') {
        layout();
        row.open = time(() => button.click());
      } else button.click();
      if (tail) {
        check(button.wordStart === source.lastIndexOf(lookupText) &&
          app.requests === requests + 1 && app.lastRequest.mode === 'dict' &&
          app.lastRequest.text === lookupText && app.lastRequest.context === context, 'lookup context');
      }
      if (step !== 'edit') {
        emit({ kind: 'retranslating', id: ++id });
        const visible = view.hidden ? lookup : view;
        check(!back.hidden && !visible.hidden && visible.textContent === (step === 'explain' ? source : lookupText), step);
        if (measureLookup) {
          const kept = Array.from(view.children);
          row.detached = original.filter((word, i) => kept[i] !== word).length;
          const retained = current || varied || tail;
          check(row.detached === (retained ? 0 : 480) && view.hidden === retained, 'mounted');
          check(visible.scrollTop === 0 && result.scrollTop === 0, 'lookup scroll');
        }
      }
      if (step === 'changed' || step === 'remote') {
        known = !known;
        if (collect) {
          const word = lookupText.toLowerCase();
          check(lookup.firstElementChild.className === 'w', 'uncollected');
          if (step === 'changed') {
            emit({ kind: 'collected', id, word, isNew: true });
            check(lookup.firstElementChild.className === 'w known', 'collected');
          }
          if (snapshot) {
            check(lists[1][0] === word, 'snapshot word');
            layout();
            const start = performance.now();
            await refresh(app, known);
            layout();
            row[step + 'Focus'] = performance.now() - start;
            check(lookup.firstElementChild.className === 'w known', 'snapshot highlight');
          }
        } else await refresh(app, known);
        if (sameCard) check(original.every((word, i) =>
          word.className === expected(i, !known)), 'hidden highlights');
      }
      // Resolve the outgoing card's layout before timing only the return.
      layout();
      row[step] = time(() => (step === 'edit' ? edit : back).click());
      check(view.textContent === source && view.children.length === original.length &&
        tr.textContent === translation && back.hidden && !view.hidden, step);
      if (step !== 'edit') {
        check(Math.abs(view.scrollTop - 48) <= 1 && Math.abs(result.scrollTop - 96) <= 1, 'scroll');
        check(document.activeElement === (step === 'explain' ? explain : view.children[index]), 'focus');
      }
      let replaced = 0;
      const restored = Array.from(view.children);
      for (let i = 0; i < restored.length; i++) {
        if (restored[i] !== original[i]) replaced++;
        check(restored[i].className === expected(i, known), 'highlight');
      }
      if (tail && step === 'lookup') {
        check(restored[index].tabIndex === 0 && restored[0].tabIndex === -1, 'tab stop');
        row.handlers = restored.reduce((count, word) =>
          count + Number(!!word.onclick) + Number(!!word.onfocus), 0);
      }
      check(replaced === (current || measureLookup ? 0 : 480), 'nodes');
      if (measureLookup) check(lookup.hidden && !lookup.textContent, 'lookup cleared');
      row.replaced = replaced;
    }
    if (measureLookup) row.trip = row.open + row.lookup;
    if (snapshot) {
      row.confirmTotal = row.changedFocus + row.changed;
      row.remoteTotal = row.remoteFocus + row.remote;
    }
    return row;
  }
  const rows = [[], []];
  const pairs = [[before, after]];
  if (mirror) pairs.push(mirror);
  if (varied && !collect) {
    for (const pair of pairs) for (const app of pair) await refresh(app, true);
  }
  for (let round = 1; round <= warmup + samples; round++) {
    // In the repeated sample the word list alternates. Balance both states across orders.
    const first = tail && !varied ? (round >> 1) % 2 : round % 2;
    for (const pair of pairs) {
      for (const side of first ? [0, 1] : [1, 0]) {
        const version = pair === mirror ? 1 - side : side;
        const row = await sample(pair[side], round, version === 1);
        if (round > warmup) rows[version].push(row);
      }
    }
  }
  const lookup = 'Back from lookup / 查词返回 / 查詞返回';
  const common = snapshot ? {
    changedFocus: 'Confirm collection on focus / 获焦确认收录 / 取得焦點確認收錄',
    changed: 'Back after confirmation / 确认后返回 / 確認後返回',
    confirmTotal: 'Confirm + back / 确认并返回 / 確認並返回',
    remoteFocus: 'Add one word on focus / 获焦新增一词 / 取得焦點新增一詞',
    remote: 'Back after addition / 新增后返回 / 新增後返回',
    remoteTotal: 'Add + back / 新增并返回 / 新增並返回',
  } : {
    changed: collect ? 'Back after collecting one word / 收录一词后返回 / 收錄一詞後返回'
      : 'Back after word list change / 词表变化后返回 / 詞表變更後返回',
  };
  const build = 'Build / 首建 / 首次建立';
  if (measureLookup) return report(label, warmup, samples, rows, {
    ...(!sameCard && { build }),
    ...(varied && !collect && { refresh: 'Refresh / 刷新 / 重新整理' }),
    open: 'Open lookup / 进入查词 / 進入查詞',
    lookup, ...common,
    trip: 'Open + back / 查词往返 / 查詞往返',
  }, {
    detached: 'Detached words / 移出原文词节点 / 移出原文詞節點',
    ...(tail && { handlers: 'Word onclick + onfocus / 词按钮事件绑定 / 詞按鈕事件綁定' }),
  });
  return report(label, warmup, samples, rows, {
    build, lookup, ...common,
    explain: 'Back from explanation / 讲解返回 / 講解返回',
    edit: 'Close unchanged editor / 未改退出编辑 / 未修改結束編輯',
  }, { replaced: 'Replaced words per return / 每次返回替换词节点 / 每次返回替換詞節點' });
}

function report(label, warmup, samples, rows, timings, counts) {
  const stats = (list, key) => {
    const data = list.map(r => r[key]).sort((a, b) => a - b);
    return [0.5, 0.95].map(p => (1000 * data[Math.ceil(p * data.length) - 1]).toFixed(2)).join('/');
  };
  const plan = warmup + ' + ' + samples;
  const pairs = rows[0].length / samples;
  const rounds = pairs === 1 ? plan : pairs + ' × (' + plan + ')';
  return [label + ' · ' + rounds + ' · µs p50/p95 · baseline → current / 基线 → 当前 / 基線 → 目前',
    ...Object.keys(timings).map(k => timings[k] + '  ' + rows.map(r => stats(r, k)).join(' → ')),
    ...Object.keys(counts).map(k => counts[k] + '  ' + rows.map(r => r[0][k]).join(' → ')),
  ].join('\n');
}

async function mock(script) {
  const app = { words: [], requests: 0 };
  const main = await start('index', {}, {
    retranslate: args => { app.requests++; app.lastRequest = args; },
    lexicon_words: () => app.words,
    window_focus_snapshot: () => ({ revision: app.words.length, words: app.words, due: 0 }),
  }, undefined, script);
  // Avoid charging every word for the test harness's unrelated form and event machinery.
  const create = main.document.createElement;
  // Dispatch both direct and delegated handlers through the same event path.
  const { focus, click } = create('span');
  class Word {
    setAttribute(name, value) { this[name] = value; }
    get classList() { return this; }
    toggle(name, on) { this.className = on ? 'w ' + name : 'w'; }
  }
  Object.assign(Word.prototype, { focus, click });
  // Give both update paths a mock DOM call. Preserve the old scenarios' plain field.
  class RevisitWord extends Word {
    get className() { return this.classes; }
    set className(value) { this.classes = value; }
    toggle(name, on) { this.classes = on ? 'w ' + name : 'w'; }
  }
  const Span = sameCard ? RevisitWord : Word;
  main.document.createElement = tag => tag === 'span' ? new Span() : create(tag);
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
  const app = window.bench = { words: [], requests: 0 };
  window.requestAnimationFrame = cb => frames.push(cb);
  window.__TAURI__ = {
    event: { listen: async (name, cb) => { handlers[name] = cb; } },
    core: { invoke: async (name, args) => {
      if (name === 'retranslate') { app.requests++; app.lastRequest = args; }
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
  return measure(apps[0], apps[1], base + ' · DOM + layout / 布局 / 佈局', 5, 31);
}

function page(version) {
  const script = code => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
  return read('index.html')
    .replace('<link rel="stylesheet" href="style.css" />', () => '<style>' + version('style.css') + '</style>')
    .replace(/<script src="([^"]+)"><\/script>/g, (_, file) => file === 'main.js'
      ? script('(' + installMock + ')()') + script(version(file)) : script(version(file)));
}

async function run() {
  if (outputFile) {
    const pages = JSON.stringify([page(old), page(read)]).replace(/</g, '\\u003c');
    const html = '<!doctype html><meta charset="utf-8"><title>Glance</title><pre id="stats"></pre>' +
      '<script>const output = document.getElementById("stats");const base = ' + JSON.stringify(base) +
      ';const scenario = ' + JSON.stringify(scenario) + ';const sameCard = ' + sameCard +
      ';const compare = ' + compare + ';\n' + measure + '\n' +
      report + '\n(' + browser + ')(' + pages + ').then(text => output.textContent = text,' +
      'error => output.textContent = String(error))</script>';
    writeFileSync(outputFile, html, { flag: 'wx' });
    return;
  }
  const before = await mock(baseline);
  const after = await mock(read('main.js'));
  // Reverse both creation and timing order on independent pages for each tail sample.
  const mirror = scenario === 'tail' || sameCard
    ? [await mock(read('main.js')), await mock(baseline)] : null;
  // With just one build, warm up the repeated clicks before timing them.
  const warmup = sameCard ? 100 : 20;
  console.log(await measure(before, after, base + ' · JS · mock DOM / 模拟 / 模擬', warmup, 101, mirror));
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
