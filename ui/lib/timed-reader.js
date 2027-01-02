'use strict';
window.GlanceTimedReader = function ({ $, elem, msg, locale, entries, invoke, rememberWord, show, back }) {
  const model = window.GlanceTimedReading, key = 'glance.timedReading.v1';
  const get = name => $('#timed-' + name);
  let run, data, known, timer, unreadable, unsaved;
  const busy = () => !run || !!run.saving || !!run.returning;
  const fresh = () => run.story.terms.filter(term => !known.has(term.word));

  function load() {
    known = new Set(entries().map(e => e.word));
    data = { history: [], best: {}, progress: {} };
    unreadable = unsaved = false;
    try {
      const raw = localStorage.getItem(key);
      if (raw != null) data = model.restore(JSON.parse(raw));
    } catch { unreadable = true; }
  }

  function finish() {
    const { story, elapsed, parts, correct } = run;
    const row = { id: story.id, at: Date.now(), elapsed, parts, correct };
    run.result = model.result(row);
    run.trend = model.record(data, row);
  }

  function checkpoint() {
    const { story, startedAt, elapsed, parts, picks, pick, result } = run;
    // Clear the draft and save its grade together. Returning from feedback
    // must never append another copy of the completed attempt.
    if (result) delete data.progress[story.id];
    else {
      const draft = { startedAt, elapsed, parts, picks: picks.slice(), feedback: pick != null };
      if (elapsed === null) {
        // Rebase the wall-clock start so time away still counts after a correction.
        draft.spent = Math.min(story.ms, Math.floor(performance.now() - run.start));
        draft.startedAt = Math.max(0, Date.now() - draft.spent);
      }
      data.progress[story.id] = draft;
    }
    if (unreadable) return;
    try {
      localStorage.setItem(key, JSON.stringify(data));
      unsaved = false;
    } catch { unsaved = true; }
  }

  function saveReadingTime() {
    if (run?.phase === 'reading') checkpoint();
  }

  function resumeLabel(story) {
    const saved = data.progress[story.id];
    if (!saved) return '';
    const state = model.resume(story, saved, Date.now());
    return state.phase === 'reading' ? msg('timedResumePart', { n: state.parts + 1 })
      : msg('timedResumeQuiz', { n: state.index + 1 });
  }

  function menu() {
    get('list').replaceChildren(...model.passages.map(passage => {
      const story = model.prepare(passage);
      const button = elem('button'), best = data.best[story.id];
      button.append(elem('b', '', story.level + ' · ' + msg(story.title)), elem('small', '', msg('timedDetails', story)));
      const label = resumeLabel(story);
      if (label) button.append(elem('small', 'timed-resume', label));
      if (best) button.append(elem('small', 'timed-best', msg('timedBest', model.result(best))));
      button.disabled = busy();
      button.onclick = () => { if (!busy() && run.phase === 'menu') start(story); };
      return button;
    }));
  }

  function history() {
    get('recent').hidden = !data.history.length;
    const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'short', timeStyle: 'short' });
    get('history').replaceChildren(...data.history.map((row, index) => {
      const passage = model.passages.find(p => p.id === row.id);
      const score = model.result(row), line = elem('li');
      const button = elem('button', 'ghost', msg('timedOpenRecord', {
        title: msg(passage.title), time: format.format(row.at),
      }));
      button.disabled = busy();
      button.onclick = () => {
        if (busy() || !['menu', 'result'].includes(run.phase) || row !== data.history[index]) return;
        const last = data.history.slice(index + 1).find(h => h.id === row.id);
        run = { phase: 'result', story: model.prepare(passage), elapsed: row.elapsed, result: score,
          trend: { change: last ? score.score - model.result(last).score : null }, added: new Set(), failed: [] };
        get('transcript').open = false;
        render();
        get('summary').focus();
      };
      const bar = elem('progress');
      bar.setAttribute('aria-hidden', 'true');
      bar.max = 100;
      bar.value = score.score;
      line.append(button, elem('span', '', msg('timedSummary', score)), bar);
      return line;
    }));
  }

  function updateClock(ms) {
    const { story, parts } = run;
    const remaining = Math.max(0, story.ms - ms), read = story.counts[parts];
    get('remaining').textContent = msg('timedLeft', { seconds: Math.ceil(remaining / 1000) });
    get('rate').textContent = msg('timedRate', { wpm: model.speed(read, ms), read, words: story.words });
    get('meter').max = story.ms;
    get('meter').value = remaining;
  }

  function tick(owner) {
    if (run !== owner || run.phase !== 'reading') return;
    const elapsed = performance.now() - run.start;
    if (elapsed >= run.story.ms) return advance(elapsed);
    updateClock(elapsed);
    timer = setTimeout(() => tick(owner), Math.min(250, run.story.ms - elapsed));
  }

  function advance(elapsed) {
    const step = model.advance(run.story, run.parts, elapsed);
    run.parts = step.parts;
    if (step.done) {
      clearTimeout(timer);
      run.elapsed = step.elapsed;
      run.phase = 'quiz';
      get('text').textContent = '';
    }
    checkpoint();
    render();
    get(step.done ? 'question' : 'text').focus();
  }

  function reading() {
    const { story, parts } = run;
    get('part').textContent = msg('timedPart', { n: parts + 1, total: story.parts.length });
    get('text').textContent = story.paragraphs[parts];
    get('read').textContent = parts + 1 === story.parts.length ? msg('timedFinish') : msg('timedContinue');
    get('read').disabled = busy();
    updateClock(performance.now() - run.start);
  }

  function quiz() {
    const owner = run, { story, index, correct, pick, parts, elapsed } = run;
    const q = story.questions[index], answered = pick != null;
    const read = story.counts[parts];
    get('pace').textContent = (parts < story.parts.length ? msg('timedExpired') + ' · ' : '') +
      msg('timedRate', { wpm: model.speed(read, elapsed), read, words: story.words });
    get('progress').textContent = msg('quizProgress', { current: index + 1, total: story.questions.length, correct });
    get('question').textContent = msg(q.prompt);
    get('choices').replaceChildren(...q.options.map((option, i) => {
      const grade = !answered ? '' : i === q.answer ? 'correct' : i === pick ? 'missed' : '';
      const button = elem('button', grade, msg(option));
      button.disabled = busy() || answered;
      button.onclick = () => {
        if (owner !== run || busy() || run.phase !== 'quiz' || run.index !== index || run.pick != null) return;
        run.pick = i;
        run.picks.push(i);
        if (i === q.answer) run.correct++;
        if (index === story.questions.length - 1) finish();
        checkpoint();
        render();
        get('next').focus();
      };
      return button;
    }));
    const answer = msg(q.options[q.answer]);
    get('feedback').textContent = !answered ? '' : pick === q.answer ? msg('quizCorrect', { answer }) : msg('quizWrong', { answer });
    get('next').hidden = !answered;
    get('next').disabled = busy();
    get('next').textContent = run.result ? msg('quizResults') : msg('collocationNext');
  }

  function results() {
    const owner = run, { result, story, trend } = run;
    get('summary').textContent = msg('timedSummary', result);
    get('coverage').textContent = msg('timedCoverage', {
      read: result.read, words: story.words, seconds: (run.elapsed / 1000).toFixed(1), goal: story.goal,
    });
    get('best').textContent = (trend.improved ? msg('raceRecord') + ' · ' : '') +
      msg('timedBest', model.result(data.best[story.id]));
    get('change').textContent = trend.change == null ? msg('timedFirst')
      : msg('timedChange', { change: (trend.change > 0 ? '+' : '') + trend.change });
    get('review').replaceChildren(...story.parts.map((part, i) => {
      const paragraph = elem('p', '', story.paragraphs[i]);
      if (locale() !== 'en') paragraph.append(elem('small', '', msg(part)));
      return paragraph;
    }));
    get('words').replaceChildren(...story.terms.map(term => {
      const row = elem('li'), { word } = term;
      row.append(elem('b', '', word), elem('span', '', msg(term.meaning)));
      if (known.has(word)) row.append(elem('small', 'timed-best', run.added.has(word) ? msg('readerAdded') : msg('roleKnown')));
      else {
        const button = elem('button', 'ghost', msg('guideAddWord', { word }));
        button.disabled = busy();
        button.onclick = () => { if (run === owner) return save([term]); };
        row.append(button);
      }
      return row;
    }));
    const count = fresh().length;
    get('all').hidden = !count;
    get('all').textContent = msg('roleAddAll', { count });
    get('again').textContent = resumeLabel(story) || msg('timedAgain');
    get('again').disabled = get('all').disabled = busy();
  }

  async function save(terms) {
    if (busy() || run.phase !== 'result') return;
    const pending = terms.filter(t => !known.has(t.word));
    if (!pending.length) return;
    const owner = run;
    run.failed = [];
    run.failedBack = false;
    for (const [i, term] of pending.entries()) {
      const { word, sentence } = term;
      run.saving = { word, index: i + 1, total: pending.length };
      render();
      try {
        const result = await invoke('add_reading_word', { word, sentence, definition: msg(term.meaning) });
        if (run !== owner) return;
        if (result?.entry?.word !== word || typeof result.added !== 'boolean') throw new Error();
        known.add(word);
        rememberWord(word);
        if (result.added) run.added.add(word);
      } catch {
        if (run !== owner) return;
        run.failed.push(word);
      }
    }
    run.saving = null;
    render();
    get(fresh().length ? 'all' : 'again').focus();
  }

  function render() {
    const { phase, story, saving, failed } = run;
    for (const id of ['menu', 'reading', 'quiz', 'result']) get(id).hidden = phase !== id;
    get('pick').hidden = get('title').hidden = !story;
    get('restart').hidden = !run.resumed || !!run.result;
    get('back').disabled = get('pick').disabled = get('restart').disabled = busy();
    get('title').textContent = story ? story.level + ' · ' + msg(story.title) : '';
    get('storage').textContent = unreadable ? msg('roleReadFailed') : unsaved ? msg('shadowUnsaved') : '';
    get('status').textContent = run.failedBack ? msg('sentenceReturnFailed')
      : saving ? msg('articleSaving', saving) : failed.length ? msg('roleFailed', { words: failed.join(', ') }) : '';
    if (phase === 'menu' || phase === 'result') history();
    else get('recent').hidden = true;
    if (phase === 'menu') menu();
    if (phase === 'reading') reading();
    if (phase === 'quiz') quiz();
    if (phase === 'result') results();
  }

  function start(story, restart = false) {
    if (!story) saveReadingTime();
    clearTimeout(timer);
    run = { story, phase: 'menu', added: new Set(), failed: [] };
    if (story) {
      const saved = restart ? null : data.progress[story.id];
      Object.assign(run, model.resume(story, saved, Date.now()));
      run.resumed = !!saved;
      run.start = performance.now() - run.spent;
      checkpoint();
    }
    get('transcript').open = false;
    get('text').textContent = '';
    get('review').replaceChildren();
    render();
    if (run.phase === 'reading') {
      tick(run);
      get('text').focus();
    } else if (run.phase === 'quiz') get(run.pick == null ? 'question' : 'next').focus();
    else get('list').firstElementChild.focus();
  }

  window.addEventListener('pagehide', saveReadingTime);
  $('#lex-timed').onclick = () => {
    load();
    show();
    start();
  };
  get('back').onclick = () => back();
  get('pick').onclick = () => { if (!busy() && run.story) start(); };
  get('again').onclick = () => { if (!busy() && run.phase === 'result') start(run.story); };
  get('restart').onclick = () => { if (!busy() && run.resumed && !run.result) start(run.story, true); };
  get('read').onclick = event => {
    if (!busy() && run.phase === 'reading' && event.detail < 2) advance(performance.now() - run.start);
  };
  get('next').onclick = () => {
    if (busy() || run.phase !== 'quiz' || run.pick == null) return;
    if (run.result) run.phase = 'result';
    else { run.index++; run.pick = null; checkpoint(); }
    render();
    get(run.result ? 'summary' : 'question').focus();
  };
  get('all').onclick = () => { if (!busy() && run.phase === 'result') return save(fresh()); };
  return {
    beginReturn() {
      if (busy()) return false;
      run.returning = true;
      render();
      return true;
    },
    returnFailed() { run.returning = false; run.failedBack = true; render(); },
    leave() {
      saveReadingTime();
      clearTimeout(timer);
      run = data = known = null;
      get('history').replaceChildren();
      get('words').replaceChildren();
      get('choices').replaceChildren();
      get('list').replaceChildren();
    },
    relabel: render,
  };
};
