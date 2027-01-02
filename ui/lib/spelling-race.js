'use strict';

window.GlanceSpellingRace = function ({ mistakes, $, elem, msg, invoke, queueTime, show, back, queue, refresh }) {
  const exit = $('#race-back'), reload = $('#race-refresh'), retry = $('#race-retry');
  const setup = $('#race-setup'), start = $('#race-start'), history = $('#race-history');
  const status = $('#race-status'), play = $('#race-play'), check = $('#race-check'), input = $('#race-input');
  const result = $('#race-result'), today = $('#race-queue'), meter = $('#race-time');
  const levels = {
    easy: { seconds: 15, name: () => msg('raceEasy'), hints: () => msg('raceEasyHints') },
    normal: { seconds: 10, name: () => msg('raceNormal'), hints: () => msg('raceNormalHints') },
    hard: { seconds: 6, name: () => msg('raceHard'), hints: () => msg('raceHardHints') },
  };
  let level = 'normal', generation = 0, timer;
  let overview = null, turn = null, last = null, pending = null;
  let reading = false, saving = false, returning = false, failure = '';
  const busy = () => reading || saving || returning;
  const count = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;

  function validScore(s) {
    return s && Object.hasOwn(levels, s.level) && count(s.ts, Number.MAX_SAFE_INTEGER) && queueTime(s.ts) &&
      count(s.total, 10) && s.total > 0 && count(s.correct, s.total) && count(s.timeouts, s.total - s.correct) &&
      count(s.longest, s.correct) && count(s.points, s.correct * 35) && s.points >= s.correct * 10;
  }

  function validHistory(h) {
    return h && Array.isArray(h.recent) && h.recent.length <= 20 && h.best && typeof h.best === 'object' &&
      !Array.isArray(h.best) && Object.entries(h.best).every(([id, s]) => validScore(s) && s.level === id) &&
      h.recent.every(s => validScore(s) && h.best[s.level]?.points >= s.points);
  }

  function validPrompt(p) {
    return typeof p?.clue === 'string' && p.clue.trim() &&
      (level === 'hard' ? p.letters === null : count(p.letters, 24) && p.letters >= 3) &&
      (level === 'easy' ? typeof p.initial === 'string' && /^[a-z]$/i.test(p.initial) : p.initial === null);
  }

  function validStep(s) {
    if (s?.index !== turn.index || typeof s.word !== 'string' || !/^[a-z]{3,24}$/i.test(s.word) ||
        !['correct', 'wrong', 'timeout'].includes(s.verdict) || !count(s.streak, turn.index + 1) ||
        !count(s.points, (turn.index + 1) * 35)) return false;
    if (turn.index + 1 < turn.total) {
      return !s.finished && validPrompt(s.next) && count(s.remaining_ms, levels[level].seconds * 1000);
    }
    const finish = s.finished;
    if (s.next || typeof finish?.record !== 'boolean' || !validHistory(finish.history)) return false;
    const score = finish.history.recent[0], missed = finish.missed;
    return score?.level === level && score.total === turn.total && score.points === s.points &&
      Array.isArray(missed) && missed.length === score.total - score.correct && new Set(missed).size === missed.length &&
      missed.every(w => typeof w === 'string' && /^[a-z]{3,24}$/i.test(w));
  }

  function renderSetup() {
    const { best, recent } = overview.history;
    for (const [id, item] of Object.entries(levels)) {
      const button = $('#race-' + id);
      button.setAttribute('aria-pressed', String(level === id));
      button.disabled = busy();
      const record = best[id] ? msg('raceBest', { points: best[id].points }) : msg('raceNoBest');
      button.replaceChildren(elem('b', '', item.name()), elem('span', '', item.hints()), elem('strong', '', record));
    }
    start.disabled = busy() || !overview.available;
    history.replaceChildren(...recent.map(s => {
      const row = elem('article'), heading = elem('div', 'race-row');
      heading.append(elem('b', '', levels[s.level].name()), elem('small', '', queueTime(s.ts)));
      row.append(heading, elem('div', '', msg('raceScore', s)));
      return row;
    }));
    if (!recent.length) history.textContent = msg('raceHistoryEmpty');
    if (last?.finished) {
      const { record, missed } = last.finished;
      $('#race-result-title').textContent = msg(record && last.points ? 'raceRecord' : 'raceComplete');
      $('#race-result-score').textContent = msg('raceScore', recent[0]);
      $('#race-misses').textContent = missed.length ? msg('raceDue', { words: missed.join(' · ') }) : '';
      today.hidden = !missed.length;
      today.disabled = busy();
    }
  }

  function renderTurn() {
    const { prompt, index, total } = turn;
    $('#race-progress').textContent = levels[level].name() + ' · ' + (index + 1) + ' / ' + total;
    $('#race-meaning').textContent = prompt.clue;
    $('#race-hint').textContent = prompt.initial
      ? msg('raceInitial', { letter: prompt.initial, count: prompt.letters })
      : prompt.letters ? msg('raceLetters', { count: prompt.letters }) : '';
    $('#race-live').textContent = msg('raceLive', { points: last?.points ?? 0, streak: last?.streak ?? 0 });
    input.readOnly = check.disabled = busy() || !!pending;
  }

  function render() {
    const blocked = failure === 'raceChanged';
    exit.disabled = saving || returning;
    exit.textContent = msg(turn ? 'raceQuit' : 'back');
    reload.hidden = !!turn && !blocked;
    reload.disabled = busy();
    retry.hidden = !pending || blocked || saving;
    retry.disabled = busy();
    setup.hidden = !overview || !!turn;
    play.hidden = !turn;
    result.hidden = !last?.finished;
    status.classList.toggle('error', !!failure);
    status.classList.toggle('missed', !failure && !!last && last.verdict !== 'correct');
    status.classList.toggle('correct', !failure && last?.verdict === 'correct');
    if (failure) status.textContent = msg(failure);
    else if (reading) status.textContent = msg('raceLoading');
    else if (last) status.textContent = msg(last.verdict === 'correct' ? 'dictationCorrect'
      : last.verdict === 'timeout' ? 'raceTimeout' : 'dictationIncorrect', { word: last.word });
    else status.textContent = overview && !overview.available ? msg('raceEmpty') : '';
    if (!setup.hidden) renderSetup();
    if (turn) renderTurn();
  }

  function leave() {
    ++generation;
    clearTimeout(timer);
    reading = saving = returning = false;
    overview = turn = pending = last = null;
    failure = input.value = status.textContent = '';
    $('#race-meaning').textContent = $('#race-hint').textContent = $('#race-misses').textContent = '';
    history.replaceChildren();
  }

  async function load() {
    if (saving || returning) return;
    leave();
    const request = generation;
    reading = true;
    render();
    exit.focus();
    try {
      const data = await invoke('spelling_race_overview');
      if (request !== generation) return;
      if (count(data?.available, 10) && validHistory(data.history)) overview = data;
      else failure = 'raceLoadFailed';
    } catch {
      if (request !== generation) return;
      failure = 'raceLoadFailed';
    }
    reading = false;
    if (returning) return;
    render();
    (overview?.available ? $('#race-' + level) : reload).focus();
  }

  // Wall-clock changes and delayed callbacks never add time. Rust checks
  // its own monotonic clock too, including for a key pressed on the boundary.
  function tick(expected) {
    if (turn !== expected || !turn || busy() || pending) return;
    const remaining = Math.max(0, turn.until - performance.now());
    meter.max = levels[level].seconds * 1000;
    meter.value = remaining;
    play.classList.toggle('urgent', remaining <= 3000);
    $('#race-clock').textContent = msg('reviewReceiptSeconds', { count: Math.ceil(remaining / 1000) });
    if (!remaining) return submit();
    timer = setTimeout(() => tick(expected), Math.min(remaining, 100));
  }

  function beginTurn(id, total, index, prompt, ms) {
    turn = { id, total, index, prompt, until: performance.now() + ms };
    input.value = '';
    render();
    input.focus();
    tick(turn);
  }

  async function begin() {
    if (busy() || turn || !overview?.available) return;
    const request = ++generation;
    reading = true;
    failure = '';
    last = null;
    render();
    try {
      const data = await invoke('start_spelling_race', { level });
      if (request !== generation) return;
      if (typeof data?.id !== 'string' || !data.id || data.level !== level || data.seconds !== levels[level].seconds ||
          !count(data.total, 10) || !data.total || !validPrompt(data.prompt)) throw 'raceLoadFailed';
      reading = false;
      beginTurn(data.id, data.total, 0, data.prompt, data.seconds * 1000);
    } catch (err) {
      if (request !== generation) return;
      reading = false;
      if (err === 'raceEmpty') overview.available = 0;
      else failure = 'raceLoadFailed';
      render();
      reload.focus();
    }
  }

  async function submit(retrying = false) {
    if (!turn || busy() || !!pending !== retrying || failure === 'raceChanged') return;
    const { id, total, index, until } = turn;
    if (!pending) {
      const answer = performance.now() >= until ? null : input.value.trim();
      if (answer === '') {
        failure = 'dictationEmpty';
        render();
        return input.focus();
      }
      pending = { id, index, answer };
    }
    clearTimeout(timer);
    const request = generation;
    saving = true;
    failure = '';
    render();
    try {
      const data = await invoke('answer_spelling_race', pending);
      if (data?.finished) refresh();
      if (request !== generation) return;
      if (!validStep(data)) throw 'raceInterrupted';
      saving = false;
      pending = null;
      last = data;
      mistakes.answer(last.word, last.verdict === 'correct');
      if (data.next) return beginTurn(id, total, index + 1, data.next, data.remaining_ms);
      turn = null;
      input.value = $('#race-meaning').textContent = $('#race-hint').textContent = '';
      overview.history = data.finished.history;
      render();
      result.focus();
    } catch (err) {
      if (request !== generation) return;
      saving = false;
      failure = ['raceChanged', 'raceSaveFailed'].includes(err) ? err : 'raceInterrupted';
      render();
      (failure === 'raceChanged' ? reload : retry).focus();
    }
  }

  function goBack() {
    if (saving || returning) return;
    if (turn) return load();
    return back();
  }

  $('#lex-race').onclick = () => { show(); return load(); };
  for (const id of Object.keys(levels)) {
    $('#race-' + id).onclick = () => {
      if (busy() || turn || !overview) return;
      level = id;
      renderSetup();
    };
  }
  exit.onclick = goBack;
  reload.onclick = () => { if (!reload.hidden && !busy()) return load(); };
  start.onclick = begin;
  check.onclick = () => submit();
  retry.onclick = () => submit(true);
  today.onclick = () => { if (last?.finished?.missed.length && !busy()) return queue(); };
  input.oninput = () => { if (failure === 'dictationEmpty') { failure = ''; render(); } };
  input.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) return submit();
  };

  return {
    leave, back: goBack, relabel: render,
    beginReturn() {
      if (saving || returning) return false;
      returning = true;
      clearTimeout(timer);
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      // A pending answer still needs its original recovery action. A failed
      // navigation must never turn a stale round into a retryable submission.
      if (!pending) failure = 'sentenceReturnFailed';
      render();
      if (pending) return (failure === 'raceChanged' ? reload : retry).focus();
      exit.focus();
      if (turn) tick(turn);
    },
  };
};
