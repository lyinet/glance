// Offline. Real theme handlers, synthetic events, in-memory storage and DOM.
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { compileFunction, createContext } = require('node:vm');
const { openTheme, themeControls, initialTheme, themeStartup } = require('../tests/theme-harness.js');

const [base, output, oldRoot, order] = process.argv.slice(2);
const controls = output === '--controls';
const windowBench = output === '--window';
const switches = output === '--switch';
const media = output === '--media';
const startup = output === '--startup' || windowBench;
const warmup = controls || startup || switches || media ? 80 : 20, samples = 101, batch = 128;
// Four colors across two versions. Keep at most 128 page contexts for --window.
const startupBatch = windowBench ? 16 : batch;
const before = base && readFileSync(0, 'utf8');
if (base) assert.ok(before.length);

function timer(steps, size = batch, times = []) {
  return {
    measure(i) {
      const start = process.hrtime.bigint();
      for (let j = 0; j < size; j++) steps[j % steps.length]();
      const elapsed = Number(process.hrtime.bigint() - start);
      if (i >= warmup) times.push(elapsed / size);
    },
    percentiles() {
      times.sort((a, b) => a - b);
      return [.50, .95].map(p => times[Math.ceil(times.length * p) - 1].toFixed(2));
    },
  };
}

async function prepare(scenario, stored, actions, changes, writes, baseline, legacy = false) {
  const scripts = baseline ? { 'lib/theme.js': before } : undefined;
  const app = await openTheme({ stored, scripts, legacy });
  const change = app.id('ui-theme').onchange;
  const steps = actions.map(action => {
    if (typeof action === 'boolean') return () => app.system(action);
    const event = { target: app.id('theme-' + action) };
    return () => change(event);
  });
  const clock = timer(steps);
  // Only the original --compare baseline rereads the DOM and media query.
  const original = baseline && !media;
  const listens = original || stored === 'system';
  const systemEvent = typeof actions[0] === 'boolean';
  const initialSnapshot = Number(stored === 'system');
  const snapshotsPerEvent = scenario === 'same_color' ? .5 : Number(scenario === 'follow' && original);
  return {
    measure: clock.measure,
    check(batches) {
      const events = batches * batch;
      assert.equal(app.theme(), 'light');
      assert.equal(app.storage.value, stored);
      assert.deepEqual(app.stats, { changes: changes * events, writes: writes * events, reads: 1, listeners: +listens });
      assert.deepEqual(app.activity, {
        queries: +listens,
        snapshots: initialSnapshot + snapshotsPerEvent * events,
        notifications: systemEvent && listens ? events : 0,
        rootReads: original && scenario !== 'fixed' ? events : 0,
      });
    },
    report() {
      const row = [scenario, ...clock.percentiles(), changes, writes];
      if (base) {
        const events = (warmup + samples) * batch;
        row.unshift(baseline ? base : 'worktree');
        row.push(app.activity.rootReads / events, (app.activity.snapshots - initialSnapshot) / events,
          app.activity.notifications / events, app.stats.listeners);
      }
      console.log(row.join('\t'));
    },
  };
}

function sample(runs) {
  const reversed = [...runs].reverse();
  for (let i = 0; i < warmup + samples; i++) {
    for (const run of i % 2 ? reversed : runs) run.measure(i);
    for (const run of runs) run.check(i + 1);
  }
}

function compare(runs) {
  sample(runs);
  for (const run of runs) run.report();
}

async function measure(...args) {
  const runs = [];
  if (base) runs.push(await prepare(...args, true));
  runs.push(await prepare(...args, false));
  compare(runs);
}

// Each run starts from its own HTML. Compile once and reset the simulated pages
// between batches so the timer covers only the script before the stylesheet.
function startupScript(baseline) {
  const html = baseline ? oldRoot : readFileSync('ui/index.html', 'utf8');
  const script = baseline ? before : readFileSync('ui/lib/theme.js', 'utf8');
  if (windowBench) {
    // Resolve browser globals in the page's own context, without timing VM setup.
    const step = ({ window, document }) =>
      compileFunction(script, [], { parsingContext: createContext({ window, document }) });
    return { html, baseline, step };
  }
  const boot = compileFunction(script, ['window', 'document']);
  return { html, baseline, step: ({ window, document }) => () => boot(window, document) };
}

function startupRun(stored, dark, { html, baseline, step }) {
  const follows = stored === null;
  const color = follows ? (dark ? 'dark' : 'light') : stored;
  const writes = Number(initialTheme(html) !== color);
  const pages = Array.from({ length: startupBatch }, () => themeStartup({ stored, dark, html }));
  const clock = timer(pages.map(step), pages.length);
  return {
    measure: clock.measure,
    check(n) {
      for (const page of pages) {
        const stats = page.stats;
        assert.equal(page.theme(), color);
        assert.equal(typeof page.ready, 'function');
        assert.equal(typeof page.listener, follows ? 'function' : 'undefined');
        assert.equal(stats.reads, n);
        assert.equal(stats.writes, 0);
        assert.equal(stats.queries, n * follows);
        assert.equal(stats.snapshots, n * follows);
        assert.equal(stats.datasets, baseline && !windowBench ? n : 0);
        assert.equal(stats.changes, n * writes);
        page.reset();
      }
    },
    report() {
      const n = warmup + samples;
      const stats = pages[0].stats;
      console.log([baseline ? base : 'worktree', (follows ? 'system_' : 'fixed_') + color,
        ...clock.percentiles(), stats.datasets / n, stats.changes / n, stats.snapshots / n].join('\t'));
    },
  };
}

// Keep the mock DOM and compiled code alive across both collections to
// estimate pre-paint state retained by the ready handler and media listener.
function measureHeap(versions) {
  const pages = 1024, warmup = 4, samples = 11;
  console.log({ warmup, samples, pages });
  console.log('version\tscenario\tmedian_heap_delta_bytes/page');
  for (const stored of [null, 'dark']) {
    const follows = stored === null;
    const runs = versions.map(({ html, baseline, step }) => {
      const group = Array.from({ length: pages }, () => themeStartup({ stored, dark: follows, html }));
      const boots = group.map(step);
      const deltas = [];
      function measure(i) {
        global.gc();
        const start = process.memoryUsage().heapUsed;
        for (const boot of boots) boot();
        global.gc();
        const delta = process.memoryUsage().heapUsed - start;
        for (const page of group) {
          assert.equal(page.theme(), 'dark');
          assert.equal(typeof page.ready, 'function');
          assert.equal(typeof page.listener, follows ? 'function' : 'undefined');
          assert.equal(page.stats.reads, i + 1);
          assert.equal(page.stats.queries, follows ? i + 1 : 0);
          assert.equal(page.stats.snapshots, page.stats.queries);
          assert.equal(page.stats.writes, 0);
          page.reset();
        }
        if (i >= warmup) deltas.push(delta / pages);
      }
      return { label: baseline ? base : 'worktree', measure, deltas };
    });
    const reversed = [...runs].reverse();
    for (let i = 0; i < warmup + samples; i++) {
      for (const run of i % 2 ? reversed : runs) run.measure(i);
    }
    for (const { label, deltas } of runs) {
      const median = deltas.sort((a, b) => a - b)[Math.floor(samples / 2)];
      console.log([label, follows ? 'system_dark' : 'fixed_dark', median.toFixed(2)].join('\t'));
    }
  }
}

// Time one change per page. Between samples either boot the script again
// (first choice) or return via the opposite choice (same live handler).
function switchRun(from, to, dark, first, { html, baseline, step }, times) {
  const color = mode => mode === 'system' ? (dark ? 'dark' : 'light') : mode;
  const changes = Number(color(from) !== color(to));
  const systemSwitch = from === 'system' || to === 'system';
  const suffix = systemSwitch ? (changes ? '_flip' : '_same') : '';
  const scenario = from + '_to_' + to + suffix;
  const pages = Array.from({ length: batch }, () => {
    const page = themeStartup({ stored: from, dark, html });
    const boot = step(page);
    const group = {}, previous = { target: { value: from } }, next = { target: { value: to } };
    page.document.getElementById = id => id === 'ui-theme' ? group :
      id === 'theme-' + from ? previous.target : undefined;
    const storage = page.window.localStorage;
    const { stats } = page;
    function check(mode) {
      assert.equal(page.theme(), color(mode));
      assert.equal(storage.value, mode);
      assert.equal(previous.target.checked, mode === from);
      assert.equal(next.target.checked, mode === to);
      assert.equal(typeof page.listener, mode === 'system' ? 'function' : 'undefined');
    }
    function prepare(i) {
      next.target.checked = false;
      if (first || i === 0) {
        page.reset();
        storage.value = from;
        group.onchange = undefined;
        previous.target.checked = from === 'system';
        boot();
        page.ready();
      } else {
        previous.target.checked = true;
        group.onchange(previous);
      }
      check(from);
      stats.reads = stats.writes = stats.changes = stats.snapshots = stats.queries = 0;
      previous.target.checked = false;
      next.target.checked = true;
    }
    return {
      prepare,
      choose: () => group.onchange(next),
      verify(n) {
        check(to);
        assert.equal(stats.reads, 0);
        assert.equal(stats.writes, 1);
        assert.equal(stats.changes, changes);
        assert.equal(stats.snapshots, Number(to === 'system'));
        assert.equal(stats.queries, Number(to === 'system' && (first || n === 1)));
      },
    };
  });
  const clock = timer(pages.map(page => page.choose), batch, times);
  return {
    measure(i) {
      for (const page of pages) page.prepare(i);
      clock.measure(i);
    },
    check(n) { for (const page of pages) page.verify(n); },
    report() {
      console.log([baseline ? base : 'worktree', first ? 'first' : 'repeat', scenario,
        ...clock.percentiles(), changes, Number(to === 'system')].join('\t'));
    },
  };
}

function controlsRun(scenario, baseline) {
  const legacy = baseline && controls;
  const manual = scenario === 'manual';
  const stored = manual ? 'light' : scenario;
  const app = themeControls({ stored, script: baseline ? before : undefined, html: baseline ? oldRoot : undefined });
  const { group, counts, storage, stats, nodes } = app;
  let steps = [app.bind, app.bind];
  if (manual) {
    app.bind();
    steps = ['dark', 'light'].map(mode => {
      const event = { target: nodes['theme-' + mode] };
      const change = () => group.onchange(event);
      // Even batches end in light mode. Verify the intermediate dark state too.
      change();
      assert.equal(app.theme(), mode);
      assert.equal(storage.value, mode);
      return change;
    });
    counts.lookups = 0;
    counts.checkedWrites = 0;
    counts.statusReads = 0;
    stats.writes = 0;
  }
  const clock = timer(steps);
  return {
    measure: clock.measure,
    check(batches) {
      const events = batches * batch;
      assert.equal(typeof group.onchange, 'function');
      assert.equal(app.selected(), stored);
      assert.equal(app.theme(), stored === 'dark' ? 'dark' : 'light');
      assert.equal(storage.value, stored);
      assert.equal(stats.reads, 1);
      assert.equal(stats.writes, manual ? events : 0);
      assert.equal(app.warningHidden(), true);
      assert.equal(counts.statusWrites, 0);
      assert.equal(counts.statusReads, manual && legacy ? events : 0);
      assert.equal(counts.lookups, manual ? 0 : events * (legacy ? 4 : 2));
      assert.equal(counts.checkedWrites, manual ? 0 : events * (legacy ? 3 : Number(stored !== 'system')));
    },
    report() {
      const events = (warmup + samples) * batch;
      console.log([baseline ? base : 'worktree', manual ? scenario : 'bind_' + scenario, ...clock.percentiles(),
        counts.lookups / events, counts.checkedWrites / events, counts.statusReads / events,
        stats.writes / events].join('\t'));
    },
  };
}

// Standalone CSS comparison. Only the two stylesheets and synthetic content are embedded.
async function browser(styles, base) {
  const out = document.querySelector('pre');
  const warmup = 5, samples = 31, words = 480;
  out.textContent = 'Glance  ' + JSON.stringify({ warmup, samples, words }) + '\n';
  const pages = [];
  for (const [index, css] of styles.entries()) {
    const frame = document.createElement('iframe');
    frame.width = 320;
    frame.height = 260;
    await new Promise(resolve => {
      frame.onload = resolve;
      frame.srcdoc = '<!doctype html><meta charset="utf-8"><body></body>';
      document.body.appendChild(frame);
    });
    const doc = frame.contentDocument;
    const root = doc.documentElement;
    root.dataset.theme = 'light';
    const style = doc.createElement('style');
    style.textContent = css;
    doc.head.appendChild(style);
    const text = Array.from({ length: words }, (_, i) =>
      '<span class="w' + (i % 4 ? '' : ' known') + '" role="button">Lumen</span>').join(' ');
    doc.body.innerHTML = '<div class="shell"><div class="source-view">' + text +
      '</div><input value="Glance"><button class="pill primary">Glance</button></div>';
    const last = doc.querySelector('.w:last-child');
    const color = () => frame.contentWindow.getComputedStyle(last).color;
    const times = [], counts = [];
    color();
    pages.push({
      switchTo(theme, timed) {
        const start = performance.now();
        root.dataset.theme = theme;
        const immediate = color(); // Force style resolution, before inspecting transitions.
        const elapsed = performance.now() - start;
        const transitions = doc.getAnimations().filter(a => 'transitionProperty' in a);
        if (timed) {
          times.push(elapsed * 1000);
          counts.push(transitions.length);
        }
        for (const animation of transitions) animation.finish();
        const settled = color();
        if (index === 1 && (immediate !== settled || transitions.length)) throw Error('transition');
        return settled;
      },
      report(version) {
        times.sort((a, b) => a - b);
        const p = fraction => times[Math.ceil(fraction * samples) - 1].toFixed(2);
        out.textContent += [version, p(.50), p(.95), Math.max(...counts)].join('\t') + '\n';
      },
    });
  }
  let previous;
  for (let i = 0; i < warmup + samples; i++) {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const theme = i % 2 ? 'light' : 'dark';
    const order = i % 4 < 2 ? [0, 1] : [1, 0];
    const [a, b] = order.map(j => pages[j].switchTo(theme, i >= warmup));
    if (a !== b || a === previous) throw Error('color');
    previous = a;
  }
  out.textContent += 'version\tstyle_p50_us\tstyle_p95_us\tmax_transitions\n';
  pages[0].report(base);
  pages[1].report('worktree');
}

async function run() {
  // Swap compilation, page setup, timing and reporting together.
  const baselineFirst = order !== '--reverse';
  const sides = [baselineFirst, !baselineFirst];
  if (output === '--heap') return measureHeap(sides.map(startupScript));
  if (switches) {
    // Alternating batches alone still leaves one version creating its pages first.
    // Pool the raw samples from two independent pairs in opposite orders.
    const forward = sides.map(startupScript);
    const reverse = [...sides].reverse().map(startupScript);
    console.log({ warmup, samples, batch, orders: 2 });
    console.log('version\tchoice\tscenario\tp50_ns\tp95_ns\troot_writes/event\tmedia_reads/event');
    const cases = [['light', 'dark', false], ['dark', 'light', true],
      ['system', 'dark', true], ['dark', 'system', true],
      ['system', 'dark', false], ['dark', 'system', false]];
    for (const first of [true, false]) {
      for (const args of cases) {
        const beforeTimes = [], afterTimes = [];
        const prepare = version => switchRun(...args, first, version, version.baseline ? beforeTimes : afterTimes);
        const runs = forward.map(prepare);
        sample(runs);
        sample(reverse.map(prepare));
        for (const run of runs) run.report();
      }
    }
    return;
  }
  if (startup || controls) {
    console.log(windowBench ? { warmup, samples, startupBatch, batch } : { warmup, samples, batch });
    if (startup) {
      const versions = sides.map(startupScript);
      console.log('version\tscenario\tp50_ns\tp95_ns\tdataset_accesses/start\troot_writes/start\tmedia_reads/start');
      // Interleave all four cases so a slow stretch cannot fall on just the last color.
      const cases = [[null, false], [null, true], ['light', true], ['dark', false]];
      compare(cases.flatMap(([stored, dark]) => versions.map(version => startupRun(stored, dark, version))));
    }
    console.log('version\tscenario\tp50_ns\tp95_ns\tlookups/event\tchecked_writes/event\tstatus_reads/event\tstorage_writes/event');
    for (const scenario of ['system', 'light', 'dark', 'manual']) {
      compare(sides.map(baseline => controlsRun(scenario, baseline)));
    }
    return;
  }
  if (output && !media) {
    const styles = [before, readFileSync('ui/style.css', 'utf8')];
    const input = JSON.stringify([styles, base]).replaceAll('<', '\\u003c');
    const page = '<!doctype html><meta charset="utf-8"><title>Glance</title><pre></pre><script>(' +
      browser + ')(...' + input + ').catch(e => document.querySelector("pre").textContent = e.message)</script>';
    writeFileSync(output, page, { flag: 'wx' });
    return;
  }
  console.log({ warmup, samples, batch });
  const header = 'scenario\tp50_ns\tp95_ns\troot_writes/event\tstorage_writes/event';
  console.log(base ? 'version\t' + header + '\troot_reads/event\tmedia_reads/event\tcallbacks/event\tactive_listeners' : header);
  if (media) {
    for (const legacy of [false, true]) {
      for (const duplicate of [false, true]) {
        const scenario = (legacy ? 'legacy_' : 'modern_') + (duplicate ? 'duplicate' : 'alternate');
        const actions = duplicate ? [true, true, false, false] : [true, false];
        const runs = [];
        for (const side of sides) {
          runs.push(await prepare(scenario, 'system', actions, duplicate ? .5 : 1, 0, side, legacy));
        }
        compare(runs);
      }
    }
    return;
  }
  await measure('manual', 'light', ['dark', 'light'], 1, 1);
  await measure('follow', 'system', [true, false], 1, 0);
  await measure('fixed', 'light', [true, false], 0, 0);
  await measure('same_color', 'system', ['light', 'system'], 0, 1);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
