// Offline comparison of the real key handlers. No IPC, layout or native focus.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const before = readFileSync(0, 'utf8');
const warmup = 20, samples = 101, batch = 32;

async function fixture(count, baseline) {
  const rows = Array.from({ length: count }, (_, id) => ({
    id, source: 'item ' + id, result: 'text', mode: 'translate', ts: 0,
  }));
  const page = await start('index', {}, {
    lexicon_list: () => [], history_list: () => baseline ? rows : { revision: 0, entries: rows },
  }, undefined, baseline ? before : undefined);
  await page.emit('open-lexicon');
  await page.id('tab-history').click();
  const list = page.id('lex-list');
  assert.equal(list.children.length, count);
  let scans = 0;
  // A flat fixture: all matches are direct children. Avoid timing recursive
  // traversal of the test harness's JS objects as a browser selector engine.
  list.querySelectorAll = selector => {
    if (selector !== '.lex-item') throw Error('unexpected selector');
    scans++;
    return list.children.filter(row => row.classList.contains('lex-item'));
  };
  const targets = list.children.map(row => baseline ? row : row.firstElementChild);
  targets[0].focus();
  const times = [];
  return {
    run(i) {
      const forward = i % 2 === 0;
      const key = forward ? 'ArrowDown' : 'ArrowUp';
      const initial = scans;
      const t = process.hrtime.bigint();
      for (let j = 0; j < batch; j++) page.keydown(key);
      const elapsed = Number(process.hrtime.bigint() - t);
      if (i >= warmup) times.push(elapsed / batch);
      assert.equal(page.document.activeElement, targets[forward ? batch : 0]);
      assert.equal(scans - initial, baseline ? batch : 0);
    },
    report() {
      times.sort((a, b) => a - b);
      const p = f => times[Math.ceil(times.length * f) - 1].toFixed(2);
      console.log([count, baseline ? 'base' : 'current', p(.5), p(.95), scans / ((samples + warmup) * batch)].join('\t'));
    },
  };
}

// Time real keyboard transitions. Keep selection, reference checks and assertions
// outside both intervals. Both versions use the same markup, messages and harness.
async function historyPage(count, baseline) {
  const entries = Array.from({ length: count }, (_, i) => ({
    id: String(count - i), pinned: i < count / 5, source: 'item ' + i,
    result: 'text ' + i, mode: 'translate', ts: 0,
  }));
  const page = await start('index', {}, {
    lexicon_list: () => [], history_list: () => ({ revision: 1, entries, limit: count }),
  }, undefined, baseline ? before : undefined);
  await page.emit('open-lexicon');
  await page.id('tab-history').click();
  return { page, entries };
}

function reportSelection(count, baseline, times, operations) {
  for (const [name, values] of Object.entries(times)) {
    values.sort((a, b) => a - b);
    const p = f => values[Math.ceil(values.length * f) - 1].toFixed(2);
    const variant = baseline ? (process.argv[3] === '--self' ? 'self' : 'base') : 'current';
    console.log([count, name, variant, p(.5), p(.95), operations[name]].join('\t'));
  }
}

async function selectionFixture(count, baseline) {
  const { page, entries } = await historyPage(count, baseline);
  const list = page.id('lex-list'), select = page.id('hist-select');
  const stats = page.id('lex-stats').textContent;
  const times = { enter: [], cancel: [] };
  const replaced = baseline ? count : 0;
  function transition(name, key, record) {
    const buttons = list.children.map(item => item.firstElementChild);
    const t = process.hrtime.bigint();
    page.keydown(key);
    const elapsed = Number(process.hrtime.bigint() - t);
    if (record) times[name].push(elapsed / 1000);

    const picking = name === 'enter';
    assert.equal(list.children.length, count);
    assert.ok(page.document.activeElement === (picking ? list.firstElementChild.firstElementChild : select));
    assert.equal(page.id('hist-batch').hidden, !picking);
    assert.equal(page.id('lex-stats').textContent, picking ? '0 of ' + count + ' selected' : stats);
    let changed = 0;
    for (let i = 0; i < count; i++) {
      const item = list.children[i], button = item.firstElementChild;
      if (button !== buttons[i]) changed++;
      assert.equal(item.entryKey, entries[i].id);
      assert.equal(button.tabIndex, i ? -1 : 0);
      assert.equal(button['aria-pressed'], picking ? 'false' : undefined);
      assert.equal(button['aria-expanded'], picking ? undefined : 'false');
      assert.equal(item.querySelectorAll('.h-act').length, picking ? 0 : 3);
    }
    assert.equal(changed, replaced);
  }
  return {
    run(record) {
      select.focus();
      transition('enter', 'Enter', record);
      page.keydown(' ');
      assert.equal(list.firstElementChild.firstElementChild['aria-pressed'], 'true');
      transition('cancel', 'Escape', record);
    },
    report: () => reportSelection(count, baseline, times, { enter: replaced, cancel: replaced }),
  };
}

// Enter on the same button in both versions. Count attribute writes separately
// and restore the original setters before warmup.
async function selectAllFixture(count, baseline) {
  const { page, entries } = await historyPage(count, baseline);
  const { id, keydown, document } = page;
  id('hist-select').click();
  const list = id('lex-list'), all = id('hist-all'), stats = id('lex-stats');
  const rows = list.children.map(item => item.firstElementChild);
  const middle = count / 2;
  const times = { select: [], refill: [], clear: [] };
  const writes = {};
  let changes = 0;
  function press(name, record) {
    all.focus();
    changes = 0;
    const t = process.hrtime.bigint();
    keydown('Enter');
    const elapsed = Number(process.hrtime.bigint() - t);
    if (record) times[name].push(elapsed / 1000);
    const selected = name !== 'clear';
    assert.ok(document.activeElement === all);
    assert.equal(stats.textContent, (selected ? count : 0) + ' of ' + count + ' selected');
    assert.equal(all.textContent, selected ? 'Deselect all' : 'Select all matches');
    assert.equal(id('hist-pin').disabled, !selected);
    assert.equal(id('hist-unpin').disabled, !selected);
    assert.equal(list.children.length, count);
    for (let i = 0; i < count; i++) {
      const item = list.children[i];
      assert.equal(item.entryKey, entries[i].id);
      assert.ok(item.firstElementChild === rows[i]);
      assert.equal(rows[i].tabIndex, i === middle ? 0 : -1);
      assert.equal(rows[i]['aria-pressed'], String(selected));
    }
    if (writes[name] === undefined) {
      writes[name] = changes;
      assert.equal(changes, name === 'refill' && !baseline ? 1 : count);
    }
  }
  function run(record) {
    rows[middle].focus();
    press('select', record);
    rows[middle].focus();
    keydown(' ');
    assert.equal(rows[middle]['aria-pressed'], 'false');
    assert.equal(stats.textContent, (count - 1) + ' of ' + count + ' selected');
    press('refill', record);
    press('clear', record);
  }
  const setters = rows.map(row => row.setAttribute);
  rows.forEach((row, i) => {
    row.setAttribute = (key, value) => {
      if (key === 'aria-pressed') changes++;
      setters[i].call(row, key, value);
    };
  });
  run(false);
  rows.forEach((row, i) => { row.setAttribute = setters[i]; });
  return { run, report: () => reportSelection(count, baseline, times, writes) };
}

// Compare complete keyboard tasks with the same initial and final state.
// The old handler can use Select all before removing the unwanted prefix.
function rangeSteps(count, baseline) {
  const middle = count / 2;
  const shift = { shiftKey: true };
  const keys = baseline ? {
    prefix: [[' ']], shrink: [[' '], ['ArrowDown']],
    suffix: [['a', { ctrlKey: true }], ['Home'], [' ']],
  } : {
    prefix: [['Home', shift]], shrink: [['ArrowDown', shift]], suffix: [['End', shift]],
  };
  if (baseline) {
    for (let i = 0; i < middle; i++) keys.prefix.push(['ArrowUp'], [' ']);
    for (let i = 1; i < middle; i++) keys.suffix.push(['ArrowDown'], [' ']);
    keys.suffix.push(['End']);
  }

  return { start: middle, steps: [
    { name: 'prefix', presses: keys.prefix, first: 0, last: middle, focus: 0, writes: baseline ? middle + 1 : 1 },
    { name: 'shrink', presses: keys.shrink, first: 1, last: middle, focus: 1, writes: 1 },
    { name: 'suffix', presses: keys.suffix, first: middle, last: count - 1, focus: count - 1, writes: baseline ? middle + 1 : 0 },
  ] };
}

// One simulated screen spans five rows of different heights.
function layoutScreen(list) {
  const heights = [76, 88, 76, 84, 76];
  list.clientHeight = 400;
  let top = 0;
  list.children.forEach((item, i) => {
    item.offsetTop = top;
    top += heights[i % heights.length];
  });
  return heights.length;
}

// Cross the pinned/unpinned boundary so a retraction changes the available actions.
function pageSteps(count, baseline, list) {
  const rows = layoutScreen(list);
  const start = count / 5 - 2, end = start + rows;
  const shift = { shiftKey: true };
  const presses = (direction, flags) => baseline
    ? Array(rows).fill(['Arrow' + direction, flags]) : [['Page' + direction, flags]];
  const writes = baseline ? rows : 1;
  return { start, steps: [
    { name: 'move', presses: presses('Down'), focus: end, writes: 0 },
    { name: 'extend', presses: presses('Up', shift), first: start, last: end, focus: start, writes },
    { name: 'shrink', presses: presses('Down', shift), first: end, last: end, focus: end, writes },
  ] };
}

async function rangeFixture(count, baseline) {
  const { page, entries } = await historyPage(count, baseline);
  const { id, document, keydown } = page;
  const selection = { isCollapsed: true };
  page.window.getSelection = () => selection;
  id('hist-select').click();
  const list = id('lex-list'), stats = id('lex-stats'), all = id('hist-all');
  const rows = list.children.map(item => item.firstElementChild);
  const paging = process.argv[2] === '--page';
  const { start, steps } = paging ? pageSteps(count, baseline, list) : rangeSteps(count, baseline);
  const times = Object.fromEntries(steps.map(step => [step.name, []])), operations = {};
  let announcements = 0;
  function measure({ name, presses, first, last, focus, writes }, record) {
    announcements = 0;
    const t = process.hrtime.bigint();
    for (const press of presses) keydown(press[0], press[1]);
    const elapsed = Number(process.hrtime.bigint() - t);
    if (record) times[name].push(elapsed / 1000);
    if (operations[name] === undefined) {
      assert.equal(announcements, writes);
      operations[name] = [presses.length, announcements].join('\t');
    }
    assert.ok(document.activeElement === rows[focus]);
    if (paging && !baseline) assert.equal(list.scrollTop, list.children[focus].offsetTop);
    const selected = first === undefined ? 0 : last - first + 1;
    assert.equal(stats.textContent, selected + ' of ' + count + ' selected');
    assert.equal(id('hist-pin').disabled, !selected || last < count / 5);
    assert.equal(id('hist-unpin').disabled, !selected || first >= count / 5);
    assert.equal(id('hist-delete').disabled, !selected);
    assert.equal(id('hist-csv').disabled, !selected);
    assert.equal(all.textContent, 'Select all matches');
    assert.equal(list.children.length, count);
    for (let i = 0; i < count; i++) {
      assert.equal(list.children[i].entryKey, entries[i].id);
      assert.ok(list.children[i].firstElementChild === rows[i]);
      assert.equal(rows[i].tabIndex, i === focus ? 0 : -1);
      assert.equal(rows[i]['aria-pressed'], String(!!selected && first <= i && i <= last));
    }
  }
  function run(record) {
    rows[start].focus();
    if (paging) list.scrollTop = list.children[start].offsetTop;
    for (const step of steps) measure(step, record);
    if (paging) keydown(' ');
    else { all.click(); all.click(); }
    assert.equal(stats.textContent, '0 of ' + count + ' selected');
  }
  // Count live region writes once, outside the warmup and timing samples.
  const desc = Object.getOwnPropertyDescriptor(stats, 'textContent');
  Object.defineProperty(stats, 'textContent', {
    ...desc, set(value) { announcements++; desc.set.call(this, value); },
  });
  run(false);
  Object.defineProperty(stats, 'textContent', desc);
  return { run, report: () => reportSelection(count, baseline, times, operations) };
}

async function wordbook(count, baseline) {
  const entries = Array.from({ length: count }, (_, i) => ({
    word: 'word-' + i, gloss: 'meaning', last_seen: count - i, encounters: 1,
    tags: ['test'], stage: 0, sightings: [],
  }));
  const page = await start('index', {}, {
    lexicon_list: () => entries,
  }, undefined, baseline ? before : undefined);
  await page.emit('open-lexicon');
  const selection = { isCollapsed: true };
  page.window.getSelection = () => selection;
  return page;
}

// Use identical round trips on both sides. Count row lookups only
// during preflight, then restore the original methods before warming up.
async function rowFocusFixture([view, count], baseline) {
  const { id, document, keydown } = view === 'words'
    ? await wordbook(count, baseline) : (await historyPage(count, baseline)).page;
  const list = id('lex-list'), items = [...list.children];
  const buttons = items.map(item => item.firstElementChild);
  const actions = items.map(item => item.stops[1]);
  assert.equal(items.length, count);
  buttons[0].focus();
  const arrows = Array.from({ length: batch }, (_, i) => i < batch / 2 ? 'ArrowDown' : 'ArrowUp');
  // The starting row for each arrow on the way down and back up.
  const actionPath = arrows.map((_, i) => actions[Math.min(i, batch - i)]);
  const routes = [
    { name: view + '_arrows', keys: arrows },
    { name: view + '_edges', keys: Array.from({ length: batch }, (_, i) => i % 2 ? 'Home' : 'End') },
    { name: view + '_actions', keys: arrows, fromAction: true },
  ];
  const times = {}, operations = {};
  function check(index) {
    assert.ok(document.activeElement === buttons[index]);
    assert.equal(list.children.length, count);
    items.forEach((item, i) => {
      assert.ok(list.children[i] === item);
      for (const control of item.stops) assert.equal(control.tabIndex, i === index ? 0 : -1);
    });
  }
  let lookups = 0;
  const controls = buttons.concat(actions);
  const originals = controls.map(button => button.closest);
  controls.forEach((button, i) => {
    button.closest = function (selector) {
      if (selector === '.lex-item') lookups++;
      return originals[i].call(this, selector);
    };
  });
  for (const { name, keys, fromAction } of routes) {
    lookups = 0;
    let index = 0;
    for (const [i, key] of keys.entries()) {
      if (fromAction) {
        assert.ok(actionPath[i] === actions[index]);
        actionPath[i].focus();
      }
      assert.ok(keydown(key));
      index = key === 'End' ? count - 1 : key === 'Home' ? 0 : index + (key === 'ArrowDown' ? 1 : -1);
      check(index);
    }
    const expectLookup = process.argv[2] === '--row-focus' && baseline && process.argv[3] !== '--self';
    assert.equal(lookups, expectLookup ? keys.length : 0);
    operations[name] = [keys.length, lookups].join('\t');
    times[name] = [];
  }
  controls.forEach((button, i) => { button.closest = originals[i]; });
  function run(record) {
    for (const { name, keys, fromAction } of routes) {
      const t = process.hrtime.bigint();
      for (let i = 0; i < keys.length; i++) {
        // The action route includes refocusing each row's first action.
        if (fromAction) actionPath[i].focus();
        keydown(keys[i]);
      }
      const elapsed = Number(process.hrtime.bigint() - t);
      if (record) times[name].push(elapsed / 1000);
      check(0);
    }
  }
  return { run, report: () => reportSelection(count, baseline, times, operations) };
}

// Both directions start and finish inside the same rendered page. Do not
// include card creation, synthetic layout or the focus checks in the timer.
async function wordPageFixture(count, baseline) {
  const { id, document, keydown } = await wordbook(count, baseline);
  if (count > 40) id('lex-next').click();
  const list = id('lex-list'), rows = layoutScreen(list);
  const items = [...list.children], first = 14, last = first + rows;
  const arrows = baseline && process.argv[3] !== '--self';
  const keys = arrows ? rows : 1;
  const times = { down: [], up: [] }, operations = {};
  assert.equal(items.length, 40);
  assert.equal(items[0].dataset.word, count > 40 ? 'word-40' : 'word-0');
  items[first].firstElementChild.focus();
  list.scrollTop = items[first].offsetTop;
  let focuses = 0;
  function move(name, key, index, record) {
    focuses = 0;
    const t = process.hrtime.bigint();
    for (let i = 0; i < keys; i++) keydown(key);
    const elapsed = Number(process.hrtime.bigint() - t);
    if (record) times[name].push(elapsed / 1000);
    if (operations[name] === undefined) {
      assert.equal(focuses, keys);
      operations[name] = [keys, focuses].join('\t');
    }
    assert.ok(document.activeElement === items[index].firstElementChild);
    if (!arrows) assert.equal(list.scrollTop, items[index].offsetTop);
    assert.equal(list.children.length, items.length);
    items.forEach((item, i) => {
      assert.ok(list.children[i] === item);
      assert.equal(item.firstElementChild['aria-expanded'], 'false');
      for (const control of item.stops) assert.equal(control.tabIndex, i === index ? 0 : -1);
    });
  }
  function run(record) {
    move('down', arrows ? 'ArrowDown' : 'PageDown', last, record);
    move('up', arrows ? 'ArrowUp' : 'PageUp', first, record);
  }
  const buttons = items.map(item => item.firstElementChild);
  const originals = buttons.map(button => button.focus);
  buttons.forEach((button, i) => {
    button.focus = function () { focuses++; originals[i].call(this); };
  });
  run(false);
  buttons.forEach((button, i) => { button.focus = originals[i]; });
  return { run, report: () => reportSelection(count, baseline, times, operations) };
}

// Start halfway through an odd number of full pages. Wrapping around the
// entire book cannot shorten either route. Include destination card creation.
async function wordEdgeFixture(count, baseline) {
  const { id, document, window, keydown } = await wordbook(count, baseline);
  const list = id('lex-list'), middle = (count / 40 - 1) / 2;
  const direct = !baseline || process.argv[3] === '--self';
  const times = { first: [], last: [] }, operations = {};
  function route(key, arrow) {
    if (direct) return [[key, { metaKey: true }]];
    const presses = [];
    for (let i = 0; i < middle; i++) presses.push([key], [arrow]);
    presses.push([key]);
    return presses;
  }
  const first = route('Home', 'ArrowUp'), last = route('End', 'ArrowDown');
  function move(name, presses, start, index, record) {
    // Reset outside timing. Only instrument the untimed preflight.
    window.renderLexPage(middle, null, 19);
    assert.equal(document.activeElement.closest('.lex-item').dataset.word, 'word-' + (middle * 40 + 19));
    const append = list.append;
    let cards = 0;
    if (!operations[name]) {
      list.append = function (...items) { cards += items.length; append.apply(this, items); };
    }
    // Don't charge deferred collection of earlier synthetic pages to the next route.
    global.gc();
    const t = process.hrtime.bigint();
    for (const [key, flags] of presses) keydown(key, flags);
    const elapsed = Number(process.hrtime.bigint() - t);
    if (record) times[name].push(elapsed / 1000);
    if (!operations[name]) {
      list.append = append;
      assert.equal(cards, 40 * (direct ? 1 : middle));
      operations[name] = [presses.length, cards].join('\t');
    }
    assert.equal(id('lex-range').textContent, (start + 1) + '–' + (start + 40) + ' of ' + count);
    assert.equal(list.children.length, 40);
    assert.ok(document.activeElement === list.children[index].firstElementChild);
    list.children.forEach((item, i) => {
      assert.equal(item.dataset.word, 'word-' + (start + i));
      for (const control of item.stops) assert.equal(control.tabIndex, i === index ? 0 : -1);
    });
  }
  function run(record) {
    move('first', first, 0, 0, record);
    move('last', last, count - 40, 39, record);
  }
  run(false);
  return { run, report: () => reportSelection(count, baseline, times, operations) };
}

async function compareSelection(makeFixture, warmup, samples, metric, counts = [40, 400]) {
  console.log({ warmup, samples });
  console.log('rows\taction\tvariant\tp50_us\tp95_us\t' + metric);
  for (const count of counts) {
    const reverse = process.argv[3] === '--reverse';
    const a = await makeFixture(count, !reverse);
    const b = await makeFixture(count, reverse);
    for (let i = 0; i < warmup + samples; i++) {
      (i % 2 ? b : a).run(i >= warmup);
      (i % 2 ? a : b).run(i >= warmup);
    }
    a.report();
    b.report();
  }
}

async function run() {
  assert.ok(before.length);
  if (process.argv[2] === '--compare') return compareSelection(selectionFixture, 8, 41, 'buttons_replaced');
  if (process.argv[2] === '--select-all') return compareSelection(selectAllFixture, 80, 201, 'pressed_writes');
  if (process.argv[2] === '--range') return compareSelection(rangeFixture, 32, 81, 'keys\tstatus_writes');
  if (process.argv[2] === '--page') return compareSelection(rangeFixture, 48, 101, 'keys\tstatus_writes');
  if (process.argv[2] === '--row-focus' || process.argv[2] === '--row-target') return compareSelection(rowFocusFixture, warmup, samples,
    'keys\tclosest_calls', [['words', 40], ['history', 40], ['history', 400]]);
  if (process.argv[2] === '--word-page') return compareSelection(wordPageFixture, 48, 101, 'keys\tfocus_calls');
  if (process.argv[2] === '--word-edge') return compareSelection(wordEdgeFixture, 5, 21, 'keys\tcards', [120, 360]);
  console.log({ warmup, samples, batch });
  console.log('rows\tvariant\tp50_ns\tp95_ns\tlist_queries/key');
  for (const count of [40, 400]) {
    const a = await fixture(count, true);
    const b = await fixture(count, false);
    for (let i = 0; i < warmup + samples; i++) {
      (i % 2 ? b : a).run(i);
      (i % 2 ? a : b).run(i);
    }
    a.report();
    b.report();
  }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
