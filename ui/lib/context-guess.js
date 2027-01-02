'use strict';

window.GlanceContextGuess = function ({ mistakes, $, elem, msg, invoke, show, back, entries, queue, locale }) {
  const { create, question, levelUp } = window.GlanceContextQuestions;
  const { renderChoices } = window.GlanceQuizTools;
  const get = id => $('#guess-' + id);
  const key = 'glance.context-guess.v1', historyLimit = 50;
  const seconds = ms => msg('reviewReceiptSeconds', { count: (ms / 1000).toFixed(2) });
  const score = (correct, total) => ({ correct, total, rate: Math.round(correct * 100 / total) });
  let run, history, unreadable, unsaved;

  function loadHistory() {
    unreadable = unsaved = false;
    try {
      const rows = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (!Array.isArray(rows)) throw new Error();
      history = rows.filter(row => typeof row?.word === 'string' && row.word.trim() &&
        typeof row.correct === 'boolean' && Number.isSafeInteger(row.ms) && row.ms >= 0 &&
        Number.isSafeInteger(row.at) && row.at > 0 && row.at <= 8640000000000000).slice(0, historyLimit);
    } catch {
      unreadable = true;
      history = [];
    }
  }

  function record(word, correct, ms) {
    history.unshift({ word, correct, ms, at: Date.now() });
    if (history.length > historyLimit) history.pop();
    if (!unreadable) {
      try {
        localStorage.setItem(key, JSON.stringify(history));
        unsaved = false;
      } catch {
        unsaved = true;
      }
    }
    renderHistory();
  }

  function renderHistory() {
    const correct = history.filter(row => row.correct).length;
    get('accuracy').textContent = history.length
      ? msg('guessAccuracy', score(correct, history.length)) : msg('guessNoHistory');
    get('retention').textContent = msg('guessRetention', { count: historyLimit });
    get('storage').textContent = unreadable ? msg('guessReadFailed') : unsaved ? msg('guessSaveFailed') : '';
    const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    get('history').replaceChildren(...history.map(row => {
      const result = row.correct ? msg('guessRight') : msg('guessMiss');
      return elem('li', '', [row.word, result, seconds(row.ms), format.format(row.at)].join(' · '));
    }));
  }

  function render() {
    const { card, index, targets, correct, elapsed, streak, choice, status, returning, queued } = run;
    const total = targets.length, answered = choice !== null;
    const locked = returning || status === 'saving';
    get('back').disabled = get('queue').disabled = get('again').disabled = locked;
    get('queue').hidden = !queued;
    get('card').hidden = !card;
    get('again').hidden = !!card || !total;
    get('next').hidden = !answered;
    get('next').disabled = get('add').disabled = locked;
    get('next').textContent = index + 1 === total ? msg('quizResults') : msg('collocationNext');
    get('add').hidden = !answered || choice === card.expected || status === 'saved' || status === 'changed';
    get('add').textContent = status === 'failed' ? msg('quizRetry') : msg('guessAdd');
    get('info').textContent = !total ? msg('guessEmpty') : card
      ? msg('quizProgress', { current: index + 1, total, correct })
      : msg('guessScore', { ...score(correct, total), time: seconds(elapsed) });
    get('status').textContent = run.failedBack ? msg('sentenceReturnFailed')
      : status === 'saving' ? msg('quizSaving') : status === 'failed' ? msg('quizFailed')
      : status === 'changed' ? msg('guessChanged')
      : status === 'saved' ? msg('quizQueued', { words: card.marker.word }) : '';
    if (!card) {
      get('choices').replaceChildren();
      return;
    }
    get('clue').textContent = answered ? card.sentence : card.masked;
    get('level').textContent = answered ? '' : card.hard ? msg('guessHard')
      : msg('guessHint', { letter: card.initial, count: levelUp });
    renderChoices(get('choices'), elem, card, choice, i => answer(card, i), locked);
    const right = choice === card.expected;
    get('verdict').className = !answered ? '' : right ? 'correct' : 'missed';
    get('verdict').textContent = answered ? msg(right ? 'quizCorrect' : 'quizWrong',
      { answer: card.marker.word + ' · ' + card.meaning }) : '';
    get('time').textContent = answered ? msg('guessTime', { time: seconds(run.ms), count: streak }) : '';
  }

  function present() {
    const target = run.targets[run.index];
    run.card = target ? question(target, run.streak) : null;
    run.choice = null;
    run.status = '';
    render();
    get(target ? 'clue' : 'info').focus();
    run.started = performance.now();
  }

  function newRound() {
    run = { targets: create(entries()), index: 0, correct: 0, elapsed: 0,
      streak: run?.streak || 0, queued: run?.queued || false };
    present();
  }

  function answer(card, choice) {
    if (card !== run?.card || run.choice !== null || run.returning) return;
    const right = choice === card.expected;
    run.choice = choice;
    run.ms = Math.max(0, Math.round(performance.now() - run.started));
    run.elapsed += run.ms;
    run.streak = right ? run.streak + 1 : 0;
    if (right) run.correct++;
    mistakes.answer(card.marker.word, right);
    record(card.marker.word, right, run.ms);
    render();
    get('next').focus();
  }

  get('add').onclick = async () => {
    if (!run || get('add').hidden || get('add').disabled) return;
    const owner = run, { marker } = run.card;
    run.status = 'saving';
    run.failedBack = false;
    render();
    try {
      // The existing ungraded queue command only advances the due date.
      const receipt = await invoke('queue_writing_miss', { marker });
      if (owner !== run) return;
      if (receipt?.word !== marker.word || receipt.added !== marker.added || receipt.reviews !== marker.reviews ||
          !Number.isSafeInteger(receipt.due) || receipt.due < 0 || receipt.due > marker.due) throw new Error();
      run.queued = true;
      run.status = 'saved';
    } catch (error) {
      if (owner !== run) return;
      run.status = error === 'writingChanged' ? 'changed' : 'failed';
    }
    render();
    get(run.status === 'failed' ? 'add' : 'next').focus();
  };
  $('#lex-guess').onclick = () => {
    loadHistory();
    get('recent').open = false;
    renderHistory();
    show();
    newRound();
  };
  get('next').onclick = () => {
    if (!run || run.choice === null || get('next').disabled) return;
    run.index++;
    present();
  };
  get('again').onclick = () => {
    if (run && !get('again').hidden && !run.returning) newRound();
  };
  get('back').onclick = () => back();
  get('queue').onclick = () => { if (run?.queued && !get('queue').disabled) return queue(); };

  return {
    beginReturn() {
      if (!run || run.returning || run.status === 'saving') return false;
      run.returning = true;
      render();
      return true;
    },
    returnFailed() { run.returning = false; run.failedBack = true; render(); },
    leave() {
      run = history = null;
      get('choices').replaceChildren();
      get('history').replaceChildren();
      for (const part of ['clue', 'verdict', 'time', 'status']) get(part).textContent = '';
    },
    relabel() { render(); renderHistory(); },
  };
};
