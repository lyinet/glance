'use strict';

window.GlanceCollocations = function ({ mistakes, $, elem, msg, invoke, show, back, queue, refresh }) {
  const exit = $('#collocation-back'), reload = $('#collocation-refresh'), retry = $('#collocation-retry');
  const next = $('#collocation-next'), today = $('#collocation-queue'), status = $('#collocation-status');
  const card = $('#collocation-card'), prompt = $('#collocation-prompt'), result = $('#collocation-result');
  const buttons = [0, 1, 2].map(i => $('#collocation-' + i));
  const levels = {
    easy: () => msg('collocationEasy'),
    normal: () => msg('collocationNormal'),
    hard: () => msg('collocationHard'),
  };
  const patterns = {
    verb: () => msg('collocationVerb'),
    adjective: () => msg('collocationAdjective'),
    adverb: () => msg('collocationAdverb'),
  };
  let level = 'normal', generation = 0, round = null, index = 0, missed = [];
  let reading = false, saving = false, returning = false, failure = '', pending = null, last = null;
  const busy = () => reading || saving || returning;
  const current = () => round?.questions[index];
  const blocked = () => failure === 'collocationChanged';
  const count = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  const validScore = s => count(s?.total, 0xffffffff) && count(s.correct, s.total);

  function validRound(data) {
    return data?.level === level && typeof data.id === 'string' && data.id.length > 0 &&
      validScore(data.score) && Array.isArray(data.questions) && data.questions.length <= 10 &&
      data.questions.every(q => q && [q.before, q.bridge, q.anchor, q.after].every(s => typeof s === 'string') &&
        q.anchor.trim() && q.bridge.length > 0 && Array.isArray(q.choices) && q.choices.length === 3 &&
        q.choices.every(s => typeof s === 'string' && /^[a-z]{2,32}$/.test(s)) && new Set(q.choices).size === 3 &&
        (level === 'hard' ? q.part === null : Object.hasOwn(patterns, q.part)) &&
        (level === 'easy' ? typeof q.initial === 'string' && /^[a-z]$/.test(q.initial) &&
          q.choices.some(s => s.startsWith(q.initial)) : q.initial === null));
  }

  function validReceipt(data) {
    return data?.index === index && data.choice === pending.choice && count(data.expected, 2) &&
      data.correct === (data.expected === data.choice) && typeof data.surface === 'string' &&
      /^[a-z]+$/i.test(data.surface) && typeof data.word === 'string' && data.word.trim() &&
      validScore(data.score) && data.score.total === Math.min(round.score.total + 1, 0xffffffff) &&
      data.score.correct === Math.min(round.score.correct + Number(data.correct), 0xffffffff);
  }

  function renderCard(q) {
    const total = round.questions.length;
    $('#collocation-progress').textContent = msg('collocationProgress', { current: index + 1, total });
    const hints = q.part ? [patterns[q.part]()] : [];
    if (q.initial) hints.push(msg('collocationInitial', { letter: q.initial }));
    $('#collocation-hint').textContent = hints.join(' · ');
    const blank = elem('span', last ? 'blank filled' : 'blank', last ? last.surface : msg('sentenceGap'));
    prompt.replaceChildren(elem('span', '', q.before), blank, elem('span', '', q.bridge),
      elem('span', 'cue', q.anchor), elem('span', '', q.after));
    buttons.forEach((button, i) => {
      const key = elem('kbd', '', String(i + 1));
      key.setAttribute('aria-hidden', 'true');
      button.replaceChildren(key, elem('span', '', q.choices[i]));
      button.disabled = busy() || !!last || !!pending;
      button.classList.toggle('correct', last?.expected === i);
      button.classList.toggle('missed', last?.choice === i && !last.correct);
    });
  }

  function render() {
    const q = current(), finished = !!last && index + 1 === round.questions.length;
    const locked = busy() || (!!pending && !blocked());
    exit.disabled = saving || returning;
    reload.disabled = locked;
    for (const id of Object.keys(levels)) {
      const button = $('#collocation-' + id);
      button.setAttribute('aria-pressed', String(id === level));
      button.disabled = locked;
    }
    $('#collocation-level').textContent = levels[level]();
    $('#collocation-total').textContent = round ? msg('collocationTotal', round.score) : '';
    card.hidden = !q;
    if (q) renderCard(q);
    status.classList.toggle('error', !!failure);
    status.classList.toggle('correct', !failure && last?.correct === true);
    status.classList.toggle('missed', !failure && last?.correct === false);
    if (failure) status.textContent = msg(failure);
    else if (reading) status.textContent = msg('collocationLoading');
    else if (!q) status.textContent = msg('collocationEmpty');
    else if (last) {
      const phrase = last.surface + q.bridge + q.anchor;
      status.textContent = last.correct ? msg('collocationCorrect', { phrase })
        : msg('collocationWrong', { phrase, word: last.word });
    } else status.textContent = '';
    result.hidden = !finished;
    if (finished) {
      const total = round.questions.length;
      $('#collocation-score').textContent = msg('collocationScore', { correct: total - missed.length, total });
      $('#collocation-misses').textContent = missed.length ? msg('raceDue', { words: missed.join(' · ') }) : '';
    }
    retry.hidden = !pending || blocked() || saving;
    retry.disabled = busy();
    next.hidden = !last;
    next.disabled = busy();
    next.textContent = finished ? msg('collocationAgain') : msg('collocationNext');
    today.hidden = !missed.length;
    today.disabled = locked;
  }

  function leave() {
    ++generation;
    round = last = pending = null;
    index = 0;
    missed = [];
    reading = saving = returning = false;
    failure = status.textContent = $('#collocation-misses').textContent = '';
    prompt.replaceChildren();
    for (const button of buttons) button.replaceChildren();
  }

  async function load(selected = level) {
    if (busy() || (pending && !blocked())) return;
    leave();
    const request = generation;
    level = selected;
    reading = true;
    render();
    exit.focus();
    try {
      const data = await invoke('collocation_round', { level });
      if (request !== generation) return;
      if (!validRound(data)) throw new Error();
      round = data;
    } catch {
      if (request !== generation) return;
      failure = 'collocationLoadFailed';
    }
    reading = false;
    render();
    if (!returning) (current() ? buttons[0] : reload).focus();
  }

  async function submit() {
    const request = generation;
    saving = true;
    failure = '';
    render();
    try {
      const data = await invoke('answer_collocation', pending);
      if (request !== generation) return;
      if (!validReceipt(data)) throw 'collocationInterrupted';
      last = data;
      mistakes.answer(last.word, last.correct);
      round.score = data.score;
      if (!last.correct) missed.push(last.word);
      pending = null;
    } catch (err) {
      if (request !== generation) return;
      failure = ['collocationChanged', 'collocationSaveFailed'].includes(err) ? err : 'collocationInterrupted';
    }
    saving = false;
    render();
    if (failure) return (blocked() ? reload : retry).focus();
    if (!last.correct) refresh();
    (result.hidden ? next : result).focus();
  }

  function choose(choice) {
    if (!current() || busy() || pending || last || !count(choice, 2)) return;
    pending = { id: round.id, index, choice };
    return submit();
  }

  $('#lex-collocation').onclick = () => { show(); return load(); };
  for (const id of Object.keys(levels)) {
    $('#collocation-' + id).onclick = () => { if (level !== id) return load(id); };
  }
  buttons.forEach((button, i) => { button.onclick = () => choose(i); });
  exit.onclick = () => back();
  reload.onclick = () => load();
  retry.onclick = () => { if (pending && !busy() && !blocked()) return submit(); };
  next.onclick = () => {
    if (!last || busy()) return;
    if (index + 1 === round.questions.length) return load();
    ++index;
    last = null;
    failure = '';
    render();
    buttons[0].focus();
  };
  today.onclick = () => { if (missed.length && !busy() && !today.disabled) return queue(); };

  return {
    choose, leave, relabel: render,
    beginReturn() {
      if (saving || returning) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      if (!pending) failure = 'sentenceReturnFailed';
      render();
      (pending ? (blocked() ? reload : retry) : exit).focus();
    },
  };
};
