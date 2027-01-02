'use strict';

window.GlanceVocabulary = function ({ mistakes, $, elem, msg, invoke, show, back, locale, validReviewDays }) {
  const { bands, total, round, estimate, daily, validLoad, validRecord } = window.GlanceVocabularyTest;
  const get = name => $('#vocab-' + name);
  const storageKey = 'glance.vocabulary.v1';
  const range = i => ((bands[i - 1]?.end ?? 0) + 1) + '–' + bands[i].end;
  let active, returning, failedBack, verifying, test, result, saved, history;

  function read() {
    try {
      const rows = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      if (Array.isArray(rows) && rows.every(validRecord)) return rows.slice(0, 50);
    } catch { /* Leave unreadable history untouched. */ }
    return null;
  }

  function headline(row) {
    const { size, band } = estimate(row.scores);
    return msg('vocabResult', { size: size.toLocaleString(locale()), range: range(band) });
  }

  function report(row) {
    const { scores, load } = row;
    const { band, rates } = estimate(scores);
    const list = elem('ul');
    scores.forEach(({ seen, hits }, i) => {
      const line = elem('li'), bar = elem('progress');
      bar.setAttribute('aria-hidden', 'true');
      bar.value = rates[i];
      line.append(bar, elem('span', '', msg('vocabBandRate', {
        range: range(i), hits, seen, percent: Math.round(rates[i] * 100),
      })));
      list.append(line);
    });
    return [elem('b', '', msg('vocabDaily', { count: daily(band, load) })),
      elem('div', 'vocab-note', load ? msg('vocabLoad', load) : msg('vocabFallback')), list];
  }

  function showHistory() {
    const list = get('history');
    list.replaceChildren();
    if (!history?.length) {
      list.textContent = history ? msg('vocabEmpty') : msg('vocabReadFailed');
      return;
    }
    const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    history.forEach((row, i) => {
      const details = elem('details');
      const summary = elem('summary', '', format.format(row.at) + ' · ' + headline(row));
      if (history[i + 1]) {
        const diff = estimate(row.scores).size - estimate(history[i + 1].scores).size;
        summary.append(elem('span', 'vocab-note', msg('vocabChange', { delta: (diff > 0 ? '+' : '') + diff })));
      }
      details.append(summary);
      details.ontoggle = () => {
        if (details.open && details.children.length === 1) details.append(...report(row));
      };
      list.append(details);
    });
  }

  function render() {
    const card = test?.card;
    const finishing = test && !card;
    get('back').disabled = !!finishing || returning;
    get('start').hidden = get('past').hidden = !!test;
    get('start').disabled = returning;
    get('card').hidden = !card;
    get('result').hidden = !result;
    get('status').textContent = failedBack ? msg('sentenceReturnFailed') : finishing ? msg('vocabCalculating') :
      result ? saved ? msg('vocabSaved') : msg('vocabSaveFailed') : '';
    if (result) get('result').replaceChildren(elem('strong', '', headline(result)), ...report(result));
    const choices = get('choices');
    choices.replaceChildren();
    if (!card) return;
    get('progress').textContent = msg('vocabProgress', { number: card.number, total, range: range(card.band) });
    get('word').textContent = card.target[0];
    get('assess').hidden = verifying;
    get('verify').hidden = !verifying;
    get('know').disabled = get('skip').disabled = returning;
    if (verifying) {
      const column = locale() === 'zh-TW' ? 3 : locale() === 'zh-CN' ? 2 : 1;
      for (const option of card.choices) {
        const button = elem('button', 'pill', option[column]);
        button.disabled = returning;
        button.onclick = () => answer(card, option);
        choices.append(button);
      }
    }
  }

  function next() {
    verifying = false;
    render();
    get('know').focus();
  }

  async function reviewLoad() {
    try {
      // The time budget only affects the planner's suggested goal. Use the
      // real goal and the same UTC due bucket as the review planner.
      const data = await invoke('review_goal_forecast', { minutes: 10 });
      if (!validReviewDays(data.days, 14, 'due') ||
          data.days[0].date !== new Date().toISOString().slice(0, 10)) return null;
      const load = { goal: data.current_goal, done: data.today_reviewed, due: data.days[0].due };
      return validLoad(load) ? load : null;
    } catch { return null; }
  }

  async function answer(card, choice) {
    if (!active || returning || !card || card !== test?.card || verifying !== (choice !== null)) return;
    if (choice !== null) mistakes.answer(card.target[0], choice === card.target);
    else mistakes.clear();
    test.answer(choice);
    if (test.card) return next();
    render();
    const completed = test;
    const load = await reviewLoad();
    if (test !== completed) return;
    result = { at: Date.now(), scores: completed.results, load };
    test = null;
    saved = false;
    history = read();
    if (history) {
      const rows = [result, ...history].slice(0, 50);
      try {
        localStorage.setItem(storageKey, JSON.stringify(rows));
        history = rows;
        saved = true;
      } catch { /* The current estimate is still useful without storage. */ }
    }
    showHistory();
    render();
    get('result').focus();
  }

  $('#lex-vocab').onclick = () => {
    active = true;
    returning = failedBack = false;
    result = test = null;
    history = read();
    show();
    showHistory();
    render();
    get('start').focus();
  };
  get('back').onclick = () => back();
  get('start').onclick = () => {
    if (!active || test || returning) return;
    result = null;
    test = round();
    next();
  };
  get('know').onclick = () => {
    if (!active || returning || !test?.card || verifying) return;
    verifying = true;
    render();
    get('choices').firstElementChild.focus();
  };
  get('skip').onclick = () => answer(test?.card, null);
  return {
    beginReturn() {
      if (returning || (test && !test.card)) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() { returning = false; failedBack = true; render(); },
    leave() { active = false; test = null; },
    relabel() { if (active) { render(); showHistory(); } },
  };
};
