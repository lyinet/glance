// Offline. Real theme handlers, synthetic events, in-memory storage and DOM.
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { openTheme, themeControls } = require('../tests/theme-harness.js');

const [base, output] = process.argv.slice(2);
const controls = output === '--controls';
const warmup = controls ? 80 : 20, samples = 101, batch = 128;
const before = base && readFileSync(0, 'utf8');
if (base) assert.ok(before.length);

function timer(steps) {
  const times = [];
  return {
    measure(i) {
      const start = process.hrtime.bigint();
      for (let j = 0; j < batch; j++) steps[j % 2]();
      const elapsed = Number(process.hrtime.bigint() - start);
      if (i >= warmup) times.push(elapsed / batch);
    },
    percentiles() {
      times.sort((a, b) => a - b);
      return [.50, .95].map(p => times[Math.ceil(times.length * p) - 1].toFixed(2));
    },
  };
}

async function prepare(scenario, stored, actions, changes, writes, baseline) {
  const scripts = baseline ? { 'lib/theme.js': before } : undefined;
  const app = await openTheme({ stored, scripts });
  const change = app.id('ui-theme').onchange;
  const steps = actions.map(action => {
    if (typeof action === 'boolean') return () => app.system(action);
    const event = { target: app.id('theme-' + action) };
    return () => change(event);
  });
  const clock = timer(steps);
  const listens = baseline || stored === 'system';
  const systemEvent = typeof actions[0] === 'boolean';
  const initialSnapshot = Number(stored === 'system');
  const snapshotsPerEvent = scenario === 'same_color' ? .5 : Number(scenario === 'follow' && baseline);
  return {
    measure: clock.measure,
    check(events) {
      assert.equal(app.theme(), 'light');
      assert.equal(app.storage.value, stored);
      assert.deepEqual(app.stats, { changes: changes * events, writes: writes * events, reads: 1, listeners: +listens });
      assert.deepEqual(app.activity, {
        queries: +listens,
        snapshots: initialSnapshot + snapshotsPerEvent * events,
        notifications: systemEvent && listens ? events : 0,
        rootReads: baseline && scenario !== 'fixed' ? events : 0,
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

function compare(runs) {
  const reversed = [...runs].reverse();
  for (let i = 0; i < warmup + samples; i++) {
    for (const run of i % 2 ? reversed : runs) run.measure(i);
    for (const run of runs) run.check((i + 1) * batch);
  }
  for (const run of runs) run.report();
}

async function measure(...args) {
  const runs = [];
  if (base) runs.push(await prepare(...args, true));
  runs.push(await prepare(...args, false));
  compare(runs);
}

function controlsRun(scenario, baseline) {
  const manual = scenario === 'manual';
  const stored = manual ? 'light' : scenario;
  const app = themeControls({ stored, script: baseline ? before : undefined });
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
    check(events) {
      assert.equal(typeof group.onchange, 'function');
      assert.equal(app.selected(), stored);
      assert.equal(app.theme(), stored === 'dark' ? 'dark' : 'light');
      assert.equal(storage.value, stored);
      assert.equal(stats.reads, 1);
      assert.equal(stats.writes, manual ? events : 0);
      assert.equal(app.warningHidden(), true);
      assert.equal(counts.statusWrites, 0);
      assert.equal(counts.statusReads, manual && baseline ? events : 0);
      assert.equal(counts.lookups, manual ? 0 : events * (baseline ? 4 : 2));
      assert.equal(counts.checkedWrites, manual ? 0 : events * (baseline ? 3 : Number(stored !== 'system')));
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
  if (controls) {
    console.log({ warmup, samples, batch });
    console.log('version\tscenario\tp50_ns\tp95_ns\tlookups/event\tchecked_writes/event\tstatus_reads/event\tstorage_writes/event');
    for (const scenario of ['system', 'light', 'dark', 'manual']) {
      compare([controlsRun(scenario, true), controlsRun(scenario, false)]);
    }
    return;
  }
  if (output) {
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
  await measure('manual', 'light', ['dark', 'light'], 1, 1);
  await measure('follow', 'system', [true, false], 1, 0);
  await measure('fixed', 'light', [true, false], 0, 0);
  await measure('same_color', 'system', ['light', 'system'], 0, 1);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
