'use strict';
window.GlanceGrammarPractice = function ({ $, elem, msg, show, back, locale }) {
  const { topics, weakTopics, deal, fresh, current, score, complete, answer, restore } = window.GlanceGrammar;
  const { renderChoices } = window.GlanceQuizTools;
  const english = key => window.GlanceMessages[key][0];
  const key = 'glance.grammar.v1';
  const get = name => $('#grammar-' + name);
  const input = get('input');
  let data, typing, returning, failedBack, unreadable, unsaved, empty;
  const locked = () => !data || returning;

  function save() {
    if (unreadable) return;
    try {
      localStorage.setItem(key, JSON.stringify(data));
      unsaved = false;
    } catch { unsaved = true; }
  }

  function records(weak) {
    get('stats').replaceChildren(...topics.map(topic => {
      const { hits, total } = data.stats[topic];
      const row = elem('li');
      row.append(elem('b', '', msg(topic)));
      if (weak.includes(topic)) row.append(elem('strong', '', msg('grammarWeakLabel')));
      // A rounded 79.5% must not appear to have cleared the weak-topic threshold.
      const pct = total ? Math.round(100 * hits / total) : 0;
      row.append(elem('span', '', total ? msg('grammarRate', {
        hits, total, pct: weak.includes(topic) && pct === 80 ? '<80' : pct, misses: total - hits,
      }) : msg('grammarNotTried')));
      return row;
    }));
    get('recent').hidden = !data.history.length;
    if (!data.history.length) return;
    const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'short', timeStyle: 'short' });
    get('history').replaceChildren(...data.history.map(({ hits, total, weak, at }) =>
      elem('li', '', msg('grammarRecord', {
        time: format.format(at), mode: weak ? msg('grammarWeak') : msg('grammarMixed'),
        hits, total, pct: Math.round(100 * hits / total),
      }))));
  }

  function hint(q) {
    if (q.topic === 'grammarTenses') return msg('grammarVerbHint', { verb: q.verb });
    if (q.topic === 'grammarAgreement') return msg('grammarAgreementHint', { verb: q.verb });
    if (q.timePoint) return msg('grammarTimeHint');
    return q.topic === 'grammarArticles' ? msg('grammarArticleHint') : msg('grammarPrepHint');
  }

  function render() {
    const { round } = data;
    const { picks, feedback } = round;
    const weak = weakTopics(data.stats);
    const q = current(round), solution = q.choices[q.expected];
    const pick = feedback ? picks.at(-1) : null;
    const correct = pick === q.expected;
    const localized = feedback && locale() !== 'en';
    const total = round.ids.length, hits = score(round);
    get('mixed').setAttribute('aria-pressed', String(!round.weak));
    get('weak').setAttribute('aria-pressed', String(round.weak));
    get('mixed').disabled = returning || !round.weak;
    get('weak').disabled = returning || round.weak || !weak.length;
    get('progress').textContent = complete(round)
      ? msg('grammarScore', { hits, total, pct: Math.round(100 * hits / total) })
      : msg('grammarProgress', { number: picks.length + (feedback ? 0 : 1), total, hits });
    get('meter').max = total;
    get('meter').value = picks.length;
    get('topic').textContent = msg(q.topic);
    const prompt = english(q.line);
    get('prompt').textContent = feedback ? prompt.replace('___', solution) : prompt;
    get('translation').textContent = localized ? msg(q.line) : '';
    get('choices').hidden = typing && !feedback;
    renderChoices(get('choices'), elem, q, pick, i => {
      if (!locked() && !typing && data.round === round && current(round) === q) submit(q.choices[i]);
    }, returning);
    get('fill').hidden = !typing || feedback;
    get('hint').textContent = hint(q);
    input.disabled = get('check').disabled = returning || feedback || !typing;
    get('toggle').hidden = feedback;
    get('toggle').disabled = returning;
    get('toggle').textContent = typing ? msg('grammarChoose') : msg('grammarType');
    get('feedback').className = !feedback ? '' : correct ? 'correct' : 'missed';
    get('feedback').textContent = empty ? msg('grammarEmpty') : !feedback ? ''
      : correct ? msg('grammarRight', { answer: solution }) : msg('grammarWrong', { answer: solution });
    get('explanation').textContent = feedback ? english(q.why) : '';
    get('local').textContent = localized ? msg(q.why) : '';
    get('next').hidden = !feedback;
    get('next').disabled = get('back').disabled = get('retry').disabled = returning;
    get('next').textContent = !complete(round) ? msg('collocationNext')
      : round.weak && !weak.length ? msg('grammarNewMixed') : msg('collocationAgain');
    get('error').textContent = failedBack ? msg('sentenceReturnFailed') : '';
    get('storage').textContent = unreadable ? msg('grammarUnreadable') : unsaved ? msg('grammarUnsaved') : '';
    get('retry').hidden = !unsaved;
    records(weak);
  }

  function focusQuestion() {
    (data.round.feedback ? get('next') : typing ? input : get('choices').firstElementChild).focus();
  }

  function update() {
    input.value = '';
    empty = failedBack = false;
    save();
    render();
    focusQuestion();
  }

  function submit(value) {
    if (locked() || data.round.feedback) return;
    if (answer(data, value)) return update();
    empty = true;
    render();
    input.focus();
  }

  function changeScope(weak) {
    if (locked() || data.round.weak === weak) return;
    const round = deal(data.stats, weak);
    if (!round) return;
    data.round = round;
    update();
  }

  $('#lex-grammar').onclick = () => {
    typing = returning = failedBack = unreadable = unsaved = empty = false;
    input.value = '';
    get('recent').open = false;
    try {
      const raw = localStorage.getItem(key);
      data = raw == null ? fresh() : restore(JSON.parse(raw));
      if (raw == null) save();
    } catch {
      data = fresh();
      unreadable = true;
    }
    show();
    render();
    focusQuestion();
  };
  get('mixed').onclick = () => changeScope(false);
  get('weak').onclick = () => changeScope(true);
  get('toggle').onclick = () => {
    if (locked() || data.round.feedback) return;
    typing = !typing;
    empty = false;
    render();
    focusQuestion();
  };
  get('check').onclick = () => { if (typing) submit(input.value); };
  input.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat && typing) submit(input.value);
  };
  input.oninput = () => {
    if (empty) {
      empty = false;
      get('feedback').textContent = '';
    }
  };
  get('next').onclick = () => {
    if (locked() || !data.round.feedback) return;
    if (complete(data.round)) {
      data.round = deal(data.stats, data.round.weak) || deal(data.stats, false);
    } else data.round.feedback = false;
    update();
  };
  get('retry').onclick = () => {
    if (locked() || !unsaved) return;
    save();
    render();
    if (!unsaved) focusQuestion();
  };
  get('back').onclick = () => { if (!locked()) return back(); };
  return {
    relabel: render,
    beginReturn() {
      if (locked()) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      failedBack = true;
      render();
      get('back').focus();
    },
    leave() {
      data = null;
      input.value = '';
      get('history').replaceChildren();
    },
  };
};
