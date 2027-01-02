'use strict';

window.GlanceListening = function ({ mistakes, $, elem, msg, invoke, speech, show, back, queue, refresh }) {
  const get = name => $('#listening-' + name);
  const play = get('play'), read = get('text'), ready = get('ready'), choices = get('choices');
  const status = get('status'), score = get('score'), next = get('next'), retry = get('retry');
  const exit = get('back'), reload = get('refresh'), today = get('queue');
  const modes = ['meaning', 'missing'], speeds = ['slow', 'normal', 'fast'];
  const buttons = [0, 1, 2].map(get);
  let mode = 'meaning', speed = 'normal', generation = 0;
  let round, index, misses, phase, transcript, simulation, pending, last, failure, returning;
  const current = () => round?.questions[index];
  const changed = () => failure === 'listeningChanged';
  const busy = () => returning || ['loading', 'request', 'saving'].includes(phase);
  const locked = () => busy() || (!!pending && !changed());
  const text = s => typeof s === 'string' && !!s.trim();
  const count = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  const validScore = s => count(s?.total, 0xffffffff) && count(s.correct, s.total);

  function validRound(data) {
    return data?.mode === mode && text(data.id) && validScore(data.score) &&
      Array.isArray(data.questions) && data.questions.length <= 10 &&
      data.questions.every(q => text(q?.cue) && (mode === 'meaning' || q.cue.includes('____')) &&
        Array.isArray(q.choices) && q.choices.length === 3 && q.choices.every(text) &&
        new Set(q.choices.map(s => s.trim().toLowerCase())).size === 3);
  }

  function validReceipt(data) {
    return data?.index === index && data.choice === pending.choice && count(data.expected, 2) &&
      data.correct === (data.expected === data.choice) && text(data.word) && text(data.meaning) &&
      (mode !== 'meaning' || current().cue === data.word) &&
      current().choices[data.expected] === (mode === 'meaning' ? data.meaning : data.word) &&
      validScore(data.score) && data.score.total === Math.min(round.score.total + 1, 0xffffffff) &&
      data.score.correct === Math.min(round.score.correct + Number(data.correct), 0xffffffff);
  }

  function render() {
    const q = current(), finished = !!last && index + 1 === round.questions.length;
    const reading = phase === 'reading', speaking = phase === 'speaking';
    const answering = phase === 'ready' || !!pending || !!last;
    exit.disabled = returning || phase === 'saving';
    reload.disabled = locked();
    for (const type of modes) {
      get(type).setAttribute('aria-pressed', String(type === mode));
      get(type).disabled = locked();
    }
    get('progress').textContent = q ? msg('collocationProgress', { current: index + 1, total: round.questions.length }) : '';
    get('total').textContent = round ? msg('listeningTotal', round.score) : '';
    get('card').hidden = !q;
    for (const id of speeds) {
      get(id).setAttribute('aria-pressed', String(id === speed));
      get(id).disabled = busy() || simulation || speaking || changed() || !!pending || !!last;
    }
    get('task').textContent = !q ? '' : mode === 'meaning'
      ? msg('listeningMeaningTask', { word: q.cue }) : msg('listeningMissingTask');
    get('gap').textContent = q && mode === 'missing' && answering && !last ? q.cue : '';
    get('channel').textContent = q && simulation ? msg('listeningSimulation') : '';
    get('transcript').textContent = reading || last ? transcript : '';
    play.hidden = reading || !!pending || !!last || changed();
    play.disabled = busy();
    play.textContent = speaking ? msg('stop') : simulation ? msg('listeningRead')
      : transcript ? msg('listeningReplay') : msg('listeningPlay');
    read.hidden = play.hidden || simulation;
    read.disabled = busy();
    ready.hidden = !reading;
    ready.disabled = busy();
    choices.hidden = !answering;
    buttons.forEach((button, i) => {
      button.disabled = phase !== 'ready' || busy() || changed() || !!pending;
      button.classList.toggle('correct', last?.expected === i);
      button.classList.toggle('missed', last?.choice === i && !last.correct);
      if (!answering) return button.replaceChildren();
      const shortcut = elem('kbd', '', String(i + 1));
      shortcut.setAttribute('aria-hidden', 'true');
      const option = elem('span', '', q.choices[i]);
      option.setAttribute('dir', 'auto');
      button.replaceChildren(shortcut, option);
    });
    status.classList.toggle('error', !!failure);
    status.classList.toggle('correct', !failure && last?.correct === true);
    status.classList.toggle('missed', !failure && last?.correct === false);
    if (failure) status.textContent = msg(failure);
    else if (phase === 'loading') status.textContent = msg('listeningLoading');
    else if (!q) status.textContent = msg('listeningEmpty');
    else if (last) status.textContent = last.correct ? msg('listeningCorrect', last) : msg('listeningWrong', last);
    else status.textContent = '';
    score.hidden = !finished;
    score.textContent = finished ? msg('collocationScore', { correct: index + 1 - misses, total: index + 1 }) : '';
    next.hidden = !last;
    next.disabled = busy();
    next.textContent = finished ? msg('collocationAgain') : msg('collocationNext');
    retry.hidden = !pending || changed() || phase === 'saving';
    retry.disabled = busy();
    today.hidden = !misses;
    today.disabled = locked();
  }

  function resetQuestion() {
    phase = 'idle';
    if (speech.channel === 'listening') speech.stop();
    transcript = failure = '';
    pending = last = null;
    simulation = !window.speechSynthesis || !window.SpeechSynthesisUtterance;
  }

  function leave() {
    ++generation;
    round = null;
    index = misses = 0;
    returning = false;
    resetQuestion();
    render();
  }

  async function load(selected = mode) {
    if (locked()) return;
    leave();
    const request = generation;
    mode = selected;
    phase = 'loading';
    render();
    exit.focus();
    try {
      const data = await invoke('listening_round', { mode });
      if (request !== generation) return;
      if (!validRound(data)) throw new Error();
      round = data;
    } catch {
      if (request !== generation) return;
      failure = 'listeningLoadFailed';
    }
    phase = 'idle';
    render();
    if (!returning) (current() ? play : reload).focus();
  }

  function showText() {
    simulation = true;
    phase = 'reading';
    if (speech.channel === 'listening') speech.stop();
    render();
    ready.focus();
  }

  function finishSpeech(reason) {
    if (phase !== 'speaking') return;
    if (reason === 'failed') return showText();
    phase = reason === 'ended' ? 'ready' : 'idle';
    render();
    if (!returning && !document.hidden) (phase === 'ready' ? buttons[0] : play).focus();
  }

  async function listen(useText) {
    if (!current() || busy() || pending || last || changed() || phase === 'reading') return;
    if (phase === 'speaking') return useText ? showText() : speech.stop();
    const request = generation;
    phase = 'request';
    failure = '';
    render();
    try {
      const clip = await invoke('listening_playback', { id: round.id, index, speed });
      if (request !== generation) return;
      if (!text(clip?.text) || ![0.75, 1, 1.25].includes(clip.rate)) throw new Error();
      transcript = clip.text;
      if (returning || document.hidden) {
        phase = 'idle';
        return render();
      }
      if (useText || simulation) return showText();
      phase = 'speaking';
      render();
      play.focus();
      window.GlanceListening.playClip(speech, 'listening', clip, finishSpeech);
    } catch (err) {
      if (request !== generation) return;
      if (phase === 'speaking') return showText();
      failure = err === 'listeningChanged' ? err : 'listeningPlayFailed';
      phase = 'idle';
      render();
      if (!returning) (changed() ? reload : play).focus();
    }
  }

  async function submit() {
    const request = generation;
    phase = 'saving';
    failure = '';
    render();
    try {
      const data = await invoke('answer_listening', pending);
      if (request !== generation) return;
      if (!validReceipt(data)) throw 'listeningInterrupted';
      last = data;
      mistakes.answer(last.word, last.correct);
      round.score = last.score;
      if (!last.correct) ++misses;
      pending = null;
    } catch (err) {
      if (request !== generation) return;
      failure = ['listeningChanged', 'listeningSaveFailed'].includes(err) ? err : 'listeningInterrupted';
    }
    phase = 'feedback';
    render();
    if (failure) return (changed() ? reload : retry).focus();
    if (!last.correct) refresh();
    (score.hidden ? next : score).focus();
  }

  function choose(choice) {
    if (phase !== 'ready' || busy() || !count(choice, 2)) return;
    pending = { id: round.id, index, choice };
    return submit();
  }

  $('#lex-listening').onclick = () => { show(); return load(); };
  for (const type of modes) get(type).onclick = () => { if (mode !== type) return load(type); };
  for (const id of speeds) get(id).onclick = () => {
    if (!get(id).disabled) { speed = id; render(); }
  };
  play.onclick = () => listen(false);
  read.onclick = () => listen(true);
  ready.onclick = () => {
    if (busy() || phase !== 'reading') return;
    phase = 'ready';
    render();
    buttons[0].focus();
  };
  buttons.forEach((button, i) => { button.onclick = () => choose(i); });
  exit.onclick = () => back();
  reload.onclick = () => load();
  retry.onclick = () => { if (pending && !changed() && !busy()) return submit(); };
  next.onclick = () => {
    if (!last || busy()) return;
    if (index + 1 === round.questions.length) return load();
    ++index;
    resetQuestion();
    render();
    play.focus();
  };
  today.onclick = () => { if (misses && !locked()) return queue(); };

  return {
    choose, leave, relabel: render,
    beginReturn() {
      if (returning || phase === 'saving') return false;
      returning = true;
      if (speech.channel === 'listening') speech.stop();
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      if (!pending && !changed()) failure = 'sentenceReturnFailed';
      render();
      (changed() ? reload : pending ? retry : exit).focus();
    },
  };
};

// Both lessons use the native speech queue. A silent engine can accept a
// request without firing any events, so retire that job and enter text mode.
window.GlanceListening.playClip = function (speech, channel, { text, rate }, finish) {
  let active = true;
  const timer = setTimeout(() => {
    if (active && speech.channel === channel) speech.stop('failed');
  }, 10000 + text.length * 200 / rate);
  speech.start(text, { channel, rate, onFinish(reason) {
    active = false;
    clearTimeout(timer);
    finish(reason);
  } });
};
