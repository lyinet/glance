// Offline. Real theme handlers, synthetic events, in-memory storage and DOM.
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { openTheme } = require('../tests/theme-harness.js');

const warmup = 20, samples = 101, batch = 128;
const [base, output] = process.argv.slice(2);
const before = base && readFileSync(0, 'utf8');
if (base) assert.ok(before.length);

async function prepare(scenario, stored, actions, changes, writes, baseline) {
  const scripts = baseline ? { 'lib/theme.js': before } : undefined;
  const app = await openTheme({ stored, scripts });
  const change = app.id('ui-theme').onchange;
  const steps = actions.map(action => {
    if (typeof action === 'boolean') return () => app.system(action);
    const event = { target: app.id('theme-' + action) };
    return () => change(event);
  });
  const times = [];
  const listens = baseline || stored === 'system';
  const systemEvent = typeof actions[0] === 'boolean';
  const initialSnapshot = Number(stored === 'system');
  const snapshotsPerEvent = scenario === 'same_color' ? .5 : Number(scenario === 'follow' && baseline);
  return {
    measure(i) {
      const start = process.hrtime.bigint();
      for (let j = 0; j < batch; j++) steps[j % 2]();
      const elapsed = Number(process.hrtime.bigint() - start);
      if (i >= warmup) times.push(elapsed / batch);
    },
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
      times.sort((a, b) => a - b);
      const percentile = p => times[Math.ceil(times.length * p) - 1].toFixed(2);
      const row = [scenario, percentile(.50), percentile(.95), changes, writes];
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

async function measure(...args) {
  const runs = [];
  if (base) runs.push(await prepare(...args, true));
  runs.push(await prepare(...args, false));
  const reversed = [...runs].reverse();
  for (let i = 0; i < warmup + samples; i++) {
    for (const run of i % 2 ? reversed : runs) run.measure(i);
    for (const run of runs) run.check((i + 1) * batch);
  }
  for (const run of runs) run.report();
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
