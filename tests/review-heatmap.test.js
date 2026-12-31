const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const counts = [0, 1, 7, 8, 14, 15, 29, 30, 44, ...Array(18).fill(0), 1, 15, 0];
function snapshot({ goal = 15, values = counts, end = '2027-01-01', current = 2, best = 365 } = {}) {
  const days = values.map((reviewed, i) => ({
    date: new Date(Date.parse(end) - (29 - i) * 86_400_000).toISOString().slice(0, 10), reviewed,
  }));
  const period = n => ({ added: 0, reviewed: values.slice(-n).reduce((a, b) => a + b, 0) });
  return {
    total: 0, archived: 0, learning: 0, mastered: 0, due: 0,
    daily_goal: goal, current_streak: current, best_streak: best,
    today: period(1), last_7: period(7), last_30: period(30),
    recent_reviews: days.slice(-7), review_heatmap: days,
  };
}

const open = async (read, language, save) => {
  const app = await start('index', language ? { ui_lang: language } : {}, {
    lexicon_list: () => [], vocabulary_stats: read, echo_set_goal: save,
  });
  await app.id('lex-stats-open').click();
  return app;
};

function weeklyRows(id) {
  assert.equal(id('stats-weekly').hidden, false);
  const rows = id('stats-weekly-rows').children;
  assert.equal(rows.length, 3);
  return rows.map(row => row.children.slice(1).map(cell => cell.textContent));
}

for (const [i, language] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(language + ' · weekly report compares adjacent UTC weeks and recalculates both goals', async () => {
    let goal = 15;
    // The 1,000 reviews just outside the previous week must not contribute.
    const values = [...Array(15).fill(0), 1000, 15, 5, 15, 0, 0, 0, 15, 7, 5, 14, 0, 0, 0, 31];
    const { id, locale } = await open(() => snapshot({ goal, values, current: 1 }), i ? language : undefined, args => {
      goal = args.goal;
      return { daily_goal: goal, today_reviewed: 31, current_streak: 1 };
    });
    assert.equal(locale(), language);
    assert.equal(id('stats-weekly-title').textContent, messages.statsWeeklyTitle[i]);
    assert.equal(id('stats-weekly-note').textContent, messages.statsWeeklyNote[i]);
    assert.deepEqual(weeklyRows(id), [['57', '1'], ['50', '3'], ['+7', '-2']]);
    const dates = new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const rows = id('stats-weekly-rows').children;
    for (const [j, key] of ['statsThisWeek', 'statsLastWeek', 'statsWeekChange'].entries()) {
      const header = rows[j].firstElementChild;
      assert.equal(header.getAttribute('scope'), 'row');
      assert.equal(header.firstElementChild.textContent, messages[key][i]);
    }
    assert.equal(rows[0].firstElementChild.lastElementChild.textContent,
      dates.formatRange(new Date('2026-12-26'), new Date('2027-01-01')));
    assert.equal(rows[1].firstElementChild.lastElementChild.textContent,
      dates.formatRange(new Date('2026-12-19'), new Date('2026-12-25')));
    assert.equal(id('stats-last_7-reviewed').textContent, '57');
    id('stats-goal-edit').click();
    id('stats-goal-input').value = '5';
    await id('stats-goal-save').click();
    assert.deepEqual(weeklyRows(id), [['57', '4'], ['50', '4'], ['+7', '0']]);
    assert.equal(id('stats-heat-goal').textContent, '9/30');
  });
}

test('weekly boundaries move one UTC day across leap day, including large counts and zero baselines', async () => {
  const values = [...Array(16).fill(0), 25, 0, 0, 0, 0, 0, 0, 100, 15, 0, 0, 0, 0, 0];
  let data = snapshot({ end: '2024-02-29', values, current: 0 });
  const { id } = await open(() => data);
  assert.deepEqual(weeklyRows(id), [['115', '2'], ['25', '1'], ['+90', '+1']]);
  data = snapshot({ end: '2024-03-01', values: [...values.slice(1), 15], current: 1 });
  await id('stats-refresh').click();
  assert.deepEqual(weeklyRows(id), [['30', '2'], ['100', '1'], ['-70', '+1']]);
  data = snapshot({ values: [...Array(23).fill(0), ...Array(7).fill(0xffffffff)], current: 7 });
  await id('stats-refresh').click();
  assert.deepEqual(weeklyRows(id), [['30064771065', '7'], ['0', '0'], ['+30064771065', '+7']]);
});

for (const [i, language] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(language + ' · 30 UTC days, accessible counts and goal thresholds across New Year', async () => {
    let goal = 15;
    const { id, locale } = await open(() => snapshot({ goal }), i ? language : undefined, args => {
      goal = args.goal;
      return { daily_goal: goal, today_reviewed: 0, current_streak: 2 };
    });
    assert.equal(locale(), language);
    assert.equal(id('stats-heatmap').hidden, false);
    assert.equal(id('stats-heat-title').textContent, messages.statsHeatTitle[i]);
    assert.equal(id('stats-best').hidden, false);
    assert.equal(id('stats-best-streak').textContent, '365');
    assert.equal(id('stats-heat-total').textContent, '164');
    assert.equal(id('stats-last_30-reviewed').textContent, '164');
    assert.equal(id('stats-heat-goal').textContent, '5/30');
    const list = id('stats-heat-days'), scale = id('stats-heat-scale');
    assert.equal(list.getAttribute('aria-labelledby'), 'stats-heat-title');
    assert.equal(list.getAttribute('aria-describedby'), 'stats-heat-hint');
    assert.deepEqual(scale.children.map(el => el.textContent), ['0', '1–7', '8–14', '15–29', '30+']);
    assert.equal(list.children.length, 30);
    assert.deepEqual(list.children.slice(0, 9).map(el => el.className),
      [0, 1, 1, 2, 2, 3, 3, 4, 4].map(level => 'heat-' + level));
    for (const [j, cell] of list.children.entries()) {
      const date = j === 29 ? '2027-01-01' : '2026-12-' + String(j + 3).padStart(2, '0');
      const label = messages.statsHeatDay[i]
        .replace('{date}', j === 29 ? messages.statsForecastToday[i].replace('{date}', date) : date)
        .replace('{count}', counts[j])
        .replace('{goal}', 15)
        .replace('{status}', messages[counts[j] >= 15 ? 'statsGoalMet' : 'statsGoalBelow'][i]);
      assert.equal(cell.title, label);
      assert.equal(cell.getAttribute('aria-label'), label);
      assert.equal(cell.firstElementChild.getAttribute('datetime'), date);
      assert.equal(cell.textContent, j === 29 ? '1' : String(j + 3));
      assert.equal(cell.getAttribute('aria-current') === 'date', j === 29);
      assert.equal(cell.tabIndex, j === 29 ? 0 : -1);
    }
    id('stats-goal-edit').click();
    id('stats-goal-input').value = '5';
    await id('stats-goal-save').click();
    assert.equal(goal, 5);
    assert.equal(id('stats-heat-goal').textContent, '8/30');
    assert.equal(id('stats-heat-total').textContent, '164');
    assert.equal(id('stats-best-streak').textContent, '365');
    assert.deepEqual(scale.children.map(el => el.textContent), ['0', '1–2', '3–4', '5–9', '10+']);
    assert.equal(list.children.length, 30);
    assert.equal(list.children[2].className, 'heat-3');
    assert.ok(list.children[2].title.includes(messages.statsGoalMet[i]));
    assert.equal(id('stats-goal-days').children.length, 7);
  });
}

test('hover and keyboard share a full UTC readout, with one tab stop across leap day', async () => {
  const { id, document } = await open(() => snapshot({ end: '2024-03-01' }));
  const days = id('stats-heat-days').children, detail = id('stats-heat-detail');
  assert.equal(detail.textContent, days[29].title);
  days[28].onmouseenter();
  assert.match(detail.textContent, /2024-02-29 UTC.*15.*Met/);
  days[28].onmouseleave();
  assert.equal(detail.textContent, days[29].title);
  days[29].focus();
  for (const [key, target] of [
    ['ArrowLeft', 28], ['Home', 0], ['ArrowLeft', 0], ['ArrowRight', 1], ['End', 29], ['ArrowRight', 29],
  ]) {
    let handled = false;
    document.activeElement.onkeydown({ key, preventDefault() { handled = true; } });
    assert.equal(handled, true);
    assert.equal(document.activeElement, days[target]);
    assert.equal(detail.textContent, days[target].title);
    assert.equal(days.filter(day => day.tabIndex === 0).length, 1);
    assert.equal(days[target].tabIndex, 0);
    assert.equal(days[29].getAttribute('aria-current'), 'date');
  }
  assert.match(days[0].title, /2024-02-01 UTC/);
  days[29].onkeydown({ key: 'Tab', preventDefault() { assert.fail('Tab must leave the heatmap'); } });
  days[0].focus();
  days[8].onmouseenter();
  assert.equal(detail.textContent, days[8].title);
  days[8].onmouseleave();
  assert.equal(detail.textContent, days[0].title);
  id('stats-refresh').focus();
  assert.equal(detail.textContent, days[29].title);
});

test('refresh detaches every old cell handler before clearing or replacing the heatmap', async () => {
  let fail = false;
  const { id, document } = await open(() => {
    if (fail) throw Error('synthetic read failure');
    return snapshot();
  });
  const list = id('stats-heat-days'), detail = id('stats-heat-detail');
  const old = [...list.children];
  old[2].focus();
  fail = true;
  await id('stats-refresh').click();
  assert.equal(list.children.length, 0);
  assert.equal(detail.textContent, '');
  for (const cell of old) {
    for (const name of ['onmouseenter', 'onmouseleave', 'onblur', 'onfocus', 'onkeydown']) {
      assert.equal(cell[name], null, name);
    }
  }
  fail = false;
  await id('stats-refresh').click();
  const selected = list.children[17];
  selected.focus();
  old[2].onmouseenter?.();
  old[2].onfocus?.();
  old[2].onkeydown?.({ key: 'End', preventDefault() {} });
  old[2].onblur?.();
  old[2].onmouseleave?.();
  assert.equal(document.activeElement, selected);
  assert.equal(detail.textContent, selected.title);
  assert.deepEqual(list.children.filter(day => day.tabIndex === 0), [selected]);
});

test('empty books retain zero days and can show a best streak older than the window', async () => {
  let best = 0;
  const { id } = await open(() => snapshot({ values: Array(30).fill(0), current: 0, best }));
  assert.equal(id('stats-content').hidden, true);
  assert.deepEqual(weeklyRows(id), [['0', '0'], ['0', '0'], ['0', '0']]);
  assert.equal(id('stats-heatmap').hidden, false);
  assert.equal(id('stats-best-streak').textContent, '0');
  assert.equal(id('stats-heat-total').textContent, '0');
  assert.equal(id('stats-heat-goal').textContent, '0/30');
  assert.equal(id('stats-heat-days').children.length, 30);
  assert.ok(id('stats-heat-days').children.every(day => day.className === 'heat-0'));
  best = 730;
  await id('stats-refresh').click();
  assert.equal(id('stats-best-streak').textContent, '730');
  assert.equal(id('stats-heat-goal').textContent, '0/30');
});

test('large counts keep their exact total and a long streak does not stop at 30 days', async () => {
  const values = Array(30).fill(100);
  values[0] = values[29] = 0xffffffff;
  const { id } = await open(() => snapshot({ values, goal: 100, current: 365 }));
  assert.equal(id('stats-heat-total').textContent, String(2 * 0xffffffff + 2800));
  assert.equal(id('stats-heat-goal').textContent, '30/30');
  assert.equal(id('stats-best-streak').textContent, '365');
  assert.match(id('stats-heat-days').lastElementChild.title, /4294967295/);
  assert.match(id('stats-goal-progress').textContent, /365-day/);
});

test('legacy or inconsistent heatmaps clear stale cells without losing the seven-day view', async () => {
  const base = snapshot();
  let data = base;
  const { id } = await open(() => data);
  const days = base.review_heatmap;
  const wrongWeek = days.slice();
  [wrongWeek[26], wrongWeek[27]] = [{ ...days[26], reviewed: 1 }, { ...days[27], reviewed: 0 }];
  for (const review_heatmap of [
    undefined, days.slice(1), [null, ...days.slice(1)], [days[1], ...days.slice(1)],
    [{ ...days[0], date: '2026-11-32' }, ...days.slice(1)], [{ ...days[0], reviewed: -1 }, ...days.slice(1)],
    [{ ...days[0], reviewed: 1 }, ...days.slice(1)], wrongWeek,
  ]) {
    data = { ...base, review_heatmap, best_streak: undefined };
    await id('stats-refresh').click();
    assert.equal(id('stats-weekly').hidden, true);
    assert.equal(id('stats-weekly-rows').children.length, 0);
    assert.equal(id('stats-heatmap').hidden, true);
    assert.equal(id('stats-heat-days').children.length, 0);
    assert.equal(id('stats-heat-detail').textContent, '');
    assert.equal(id('stats-best').hidden, true);
    assert.equal(id('stats-best-streak').textContent, '');
    assert.equal(id('stats-goal-days').children.length, 7);
    assert.equal(id('stats-last_30-reviewed').textContent, '164');
    assert.equal(id('stats-error').hidden, true);
  }
  data = base;
  await id('stats-refresh').click();
  assert.equal(id('stats-heat-days').children.length, 30);
  assert.deepEqual(weeklyRows(id), [['16', '1'], ['0', '0'], ['+16', '+1']]);
  for (const legacy of [
    { ...base, last_7: { added: 0, reviewed: 17 } },
    { ...base, recent_reviews: undefined, review_heatmap: undefined },
  ]) {
    data = legacy;
    await id('stats-refresh').click();
    assert.equal(id('stats-weekly').hidden, true);
    assert.equal(id('stats-weekly-rows').children.length, 0);
    assert.equal(id('stats-last_30-reviewed').textContent, '164');
    assert.equal(id('stats-error').hidden, true);
  }
});

test('UTC midnight drops the oldest day, moves the marker and preserves the record across a failed refresh', async () => {
  const timers = new Set();
  const browser = {
    setTimeout(run, delay) {
      const job = { run, delay };
      timers.add(job);
      return job;
    },
    clearTimeout(job) { timers.delete(job); },
  };
  const values = [30, ...Array(27).fill(0), 1, 15];
  let now = Date.UTC(2026, 11, 31, 23, 59, 59), fail = false;
  const { window, id } = await start('index', {}, {
    vocabulary_stats: () => {
      if (fail) throw Error('synthetic read failure');
      return now < Date.UTC(2027, 0, 1)
        ? snapshot({ end: '2026-12-31', values })
        : snapshot({ values: [...values.slice(1), 0] });
    },
  }, undefined, undefined, browser);
  window.Date = class extends Date { static now() { return now; } };
  await id('lex-stats-open').click();
  const list = id('stats-heat-days');
  assert.equal(id('stats-heat-goal').textContent, '2/30');
  assert.equal(id('stats-heat-total').textContent, '46');
  assert.match(list.lastElementChild.title, /Today.*2026-12-31/);
  const midnight = [...timers].at(-1);
  assert.equal(midnight.delay, 1000);
  now += 1000;
  await midnight.run();
  assert.equal(id('stats-heat-goal').textContent, '1/30');
  assert.equal(id('stats-heat-total').textContent, '16');
  assert.equal(id('stats-best-streak').textContent, '365');
  assert.match(id('stats-goal-progress').textContent, /2-day streak/);
  assert.match(list.firstElementChild.title, /2026-12-03/);
  assert.match(list.lastElementChild.title, /Today.*2027-01-01.*0\/15/);
  assert.equal(list.children.filter(day => day.getAttribute('aria-current') === 'date').length, 1);
  fail = true;
  await id('stats-refresh').click();
  assert.equal(id('stats-error').hidden, false);
  assert.equal(id('stats-weekly').hidden, true);
  assert.equal(id('stats-weekly-rows').children.length, 0);
  assert.equal(id('stats-heatmap').hidden, true);
  assert.equal(list.children.length, 0);
  fail = false;
  await id('stats-refresh').click();
  assert.equal(list.children.length, 30);
  assert.equal(id('stats-best-streak').textContent, '365');
  assert.deepEqual(weeklyRows(id), [['16', '1'], ['0', '0'], ['+16', '+1']]);
});

for (const [i, language] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(language + ' · both exports match the heatmap and rolling weeks across leap day and a goal change', async () => {
    let goal = 10, markdown, csv, reads = 0;
    const values = [...Array(15).fill(0), 1000, 10, 5, 10, 10, 0, 0, 0, 9, 6, 0, 0, 0, 31, 0];
    const t = key => messages[key][i];
    const path = 'Downloads/Glance-review-stats-2.csv';
    const { id, locale } = await start('index', i ? { ui_lang: language } : {}, {
      vocabulary_stats: () => {
        reads++;
        return { ...snapshot({ values, end: '2024-03-01', goal, current: 1 }), tags: {
          'synthetic-tag': { active: 1, due: 0, mastered: 0, archived: 0 },
        } };
      },
      echo_set_goal: args => { goal = args.goal; },
      copy: args => { markdown = args.text; },
      export_review_stats: args => { csv = structuredClone(args.rows); return path; },
    });
    await id('lex-stats-open').click();
    assert.equal(locale(), language);
    const copy = id('stats-copy-markdown'), download = id('stats-download-csv');
    const notice = id('stats-export-message');
    assert.equal(id('stats-export').hidden, false);
    assert.equal(id('stats-export-title').textContent, t('statsExportTitle'));
    assert.equal(copy.textContent, t('statsCopyMarkdown'));
    assert.equal(download.textContent, t('statsDownloadCsv'));
    assert.equal(notice.getAttribute('role'), 'status');
    for (const [target, monthMet, thisMet, priorMet] of [[10, 5, 1, 3], [5, 8, 3, 4]]) {
      if (goal !== target) {
        id('stats-goal-edit').click();
        assert.ok(copy.disabled && download.disabled);
        id('stats-goal-input').value = String(target);
        await id('stats-goal-save').click();
      }
      assert.equal(copy.disabled, false);
      assert.equal(download.disabled, false);
      assert.equal(notice.textContent, '');
      await copy.click();
      assert.equal(notice.textContent, t('copied'));
      await download.click();
      assert.equal(notice.textContent, t('exported').replace('{path}', path));
      assert.ok(markdown.startsWith('# ' + t('statsExportTitle') + '\n'));
      assert.ok(markdown.includes('- ' + t('statsGoal') + ' ' + target + '\n'));
      assert.ok(markdown.includes(t('statsCurrent') + ' 1\n- ' + t('statsBest') + ' 365'));
      assert.ok(markdown.includes(t('statsWeeklyNote')));
      assert.equal(markdown.match(/^\| \d{4}-\d{2}-\d{2} \|/gm).length, 30);
      assert.equal(csv.length, 35);
      assert.ok(csv.every(row => row.length === 9 && row.every(v => typeof v === 'string')));
      assert.deepEqual(csv[0], ['statsPeriod', 'statsStartDate', 'statsEndDate', 'statsReviewed', 'statsGoal',
        'statsGoalStatus', 'statsGoalDays', 'statsCurrent', 'statsBest'].map(t));
      for (const [j, count] of values.entries()) {
        const date = j === 29 ? '2024-03-01' : '2024-02-' + String(j + 1).padStart(2, '0');
        const status = t(count >= target ? 'statsGoalMet' : 'statsGoalBelow');
        assert.deepEqual(csv[j + 1], [t('statsDay'), date, date, String(count), String(target), status, '', '', '']);
        assert.ok(markdown.includes('| ' + [date, count, target, status].join(' | ') + ' |\n'));
        assert.ok(id('stats-heat-days').children[j].title.includes(status));
      }
      assert.deepEqual(csv.slice(31), [
        [t('statsMonth'), '2024-02-01', '2024-03-01', '1081', String(target), '', String(monthMet), '1', '365'],
        [t('statsThisWeek'), '2024-02-24', '2024-03-01', '46', String(target), '', String(thisMet), '', ''],
        [t('statsLastWeek'), '2024-02-17', '2024-02-23', '35', String(target), '', String(priorMet), '', ''],
        [t('statsWeekChange'), '', '', '11', '', '', String(thisMet - priorMet), '', ''],
      ]);
      assert.equal(csv[31][3], id('stats-heat-total').textContent);
      assert.equal(csv[31][6] + '/30', id('stats-heat-goal').textContent);
      const weekly = weeklyRows(id);
      for (const [j, [label, from, to]] of csv.slice(32).entries()) {
        assert.ok(markdown.includes('| ' + [label, from, to, ...weekly[j]].join(' | ') + ' |\n'));
      }
      assert.ok(!markdown.includes('synthetic-tag') && !JSON.stringify(csv).includes('synthetic-tag'));
    }
    assert.equal(reads, 2, 'each export uses the displayed snapshot');
  });
}

test('30 explicit zeros remain exportable across New Year, including zero streaks and changes', async () => {
  let markdown, csv;
  const { id } = await start('index', {}, {
    vocabulary_stats: () => snapshot({ values: Array(30).fill(0), current: 0, best: 0 }),
    copy: ({ text }) => { markdown = text; },
    export_review_stats: ({ rows }) => { csv = structuredClone(rows); return 'sample.csv'; },
  });
  await id('lex-stats-open').click();
  assert.equal(id('stats-content').hidden, true);
  await id('stats-copy-markdown').click();
  await id('stats-download-csv').click();
  assert.equal(markdown.match(/\| 0 \| 15 \| Not met \|/g).length, 30);
  assert.ok(csv.slice(1, 31).every(row => row[3] === '0' && row[5] === 'Not met'));
  assert.deepEqual(csv[31], ['Last 30 days', '2026-12-03', '2027-01-01', '0', '15', '', '0', '0', '0']);
  assert.deepEqual(csv[32].slice(1, 3), ['2026-12-26', '2027-01-01']);
  assert.deepEqual(csv[34], ['Change', '', '', '0', '', '', '0', '', '']);
  assert.ok(markdown.includes('| Change |  |  | 0 | 0 |'));
});

test('an export clicked before a delayed UTC midnight timer refreshes first and stops on partial data', async () => {
  let now = Date.UTC(2024, 1, 29, 23, 59, 59), data = snapshot({ end: '2024-02-29' });
  const writes = [];
  const { window, id } = await start('index', {}, {
    vocabulary_stats: () => data,
    copy: ({ text }) => { writes.push(text); },
    export_review_stats: () => { writes.push('download'); return 'sample.csv'; },
  });
  window.Date = class extends Date { static now() { return now; } };
  await id('lex-stats-open').click();
  now += 1000;
  data = snapshot({ end: '2024-03-01', goal: 25 });
  await id('stats-copy-markdown').click();
  assert.equal(writes.length, 1);
  assert.ok(writes[0].includes('| 2024-03-01 | 0 | 25 | Not met |'));
  assert.ok(!writes[0].includes('2024-01-31'));
  assert.equal(id('stats-heat-days').lastElementChild.firstElementChild.getAttribute('datetime'), '2024-03-01');
  now += 86_400_000;
  data = { ...data, review_heatmap: undefined };
  await id('stats-download-csv').click();
  assert.equal(writes.length, 1);
  assert.equal(id('stats-export-message').textContent, messages.statsExportIncomplete[0]);
});

test('old, incomplete or inconsistent snapshots cannot export stale or invented days', async () => {
  const base = snapshot(), days = base.review_heatmap;
  let data = base, writes = 0;
  const { id } = await start('index', { ui_lang: 'zh-TW' }, {
    vocabulary_stats: () => data,
    copy: () => { writes++; }, export_review_stats: () => { writes++; return 'sample.csv'; },
  });
  await id('lex-stats-open').click();
  const copy = id('stats-copy-markdown'), download = id('stats-download-csv');
  await copy.click();
  for (const patch of [
    { daily_goal: undefined, recent_reviews: undefined, review_heatmap: undefined },
    { best_streak: undefined }, { best_streak: 1 }, { current_streak: undefined }, { daily_goal: 0 },
    { review_heatmap: days.slice(1) }, { review_heatmap: [days[1], ...days.slice(1)] },
    { review_heatmap: [null, ...days.slice(1)] }, { recent_reviews: days.slice(-6) },
    { today: undefined }, { last_7: undefined }, { last_30: undefined },
    { last_30: { reviewed: 0 } }, { last_7: { reviewed: 0 } }, { today: { reviewed: 1 } },
  ]) {
    data = { ...base, ...patch };
    await id('stats-refresh').click();
    assert.equal(id('stats-error').hidden, true);
    assert.equal(id('stats-export').hidden, false);
    assert.equal(id('stats-export-message').textContent, messages.statsExportIncomplete[2]);
    assert.ok(copy.disabled && download.disabled);
    await copy.click();
    await download.click();
  }
  assert.equal(writes, 1);
  data = base;
  await id('stats-refresh').click();
  assert.equal(id('stats-export-message').textContent, '');
  await download.click();
  assert.equal(writes, 2);
});

test('export failures allow retry and late replies cannot overwrite a new snapshot or a failed refresh', async () => {
  let pending, failRead = false, downloads = 0;
  const { id } = await start('index', { ui_lang: 'zh-CN' }, {
    vocabulary_stats: () => { if (failRead) throw Error('synthetic'); return snapshot(); },
    copy: () => { throw Error('synthetic'); },
    export_review_stats: () => {
      if (++downloads === 1) throw Error('synthetic');
      return new Promise(resolve => { pending = resolve; });
    },
  });
  await id('lex-stats-open').click();
  const copy = id('stats-copy-markdown'), download = id('stats-download-csv'), notice = id('stats-export-message');
  await copy.click();
  assert.equal(notice.textContent, messages.copyFailed[1]);
  await download.click();
  assert.equal(notice.textContent, messages.statsExportFailed[1]);
  const old = download.click();
  assert.equal(notice.textContent, messages.statsExportBusy[1]);
  assert.ok(copy.disabled && download.disabled);
  await download.click();
  assert.equal(downloads, 2);
  await id('stats-refresh').click();
  await copy.click();
  pending('old.csv');
  await old;
  assert.equal(notice.textContent, messages.copyFailed[1]);
  const current = download.click();
  failRead = true;
  await id('stats-refresh').click();
  pending('stale.csv');
  await current;
  assert.equal(id('stats-export').hidden, true);
  assert.equal(notice.textContent, '');
  assert.ok(copy.disabled && download.disabled);
});
