'use strict';

window.GlanceReaderQuiz = function ({ $, elem, msg, invoke, save, resume, queue }) {
  const { create, localWords } = window.GlanceReadingQuiz;
  const get = id => $('#quiz-' + id);
  let run;

  function render() {
    if (!run) return;
    const { questions, index, correct, choice, status, queued } = run;
    const question = questions?.[index];
    const pending = status === 'saving', answered = choice !== null;
    get('return').disabled = pending;
    get('queue').hidden = !queued.size;
    get('queue').disabled = pending;
    get('retry').hidden = status !== 'failed';
    get('next').hidden = !question || !answered || pending || status === 'failed';
    get('next').textContent = index + 1 === questions?.length ? msg('quizResults') : msg('collocationNext');
    get('card').hidden = !question;
    const info = get('info');
    if (!questions) info.textContent = msg('quizLoading');
    else if (!questions.length) info.textContent = msg('quizEmpty');
    else if (!question) {
      info.textContent = msg('quizScore', { correct, total: questions.length });
      if (queued.size) info.append(' ', msg('quizQueued', { words: [...queued].join(' · ') }));
    } else {
      info.textContent = msg('quizProgress', { current: index + 1, total: questions.length, correct });
    }
    get('choices').replaceChildren();
    for (const part of ['result', 'explain', 'source', 'status', 'clue', 'task']) get(part).textContent = '';
    if (!question) return;
    const { kind, token, meaning, clue, expected, choices, word, sentence } = question;
    get('task').textContent = kind === 'meaning' ? msg('quizMeaning', { word: token.raw })
      : kind === 'word' ? msg('quizWord', { meaning })
      : kind === 'after' ? msg('quizAfter') : kind === 'before' ? msg('quizBefore')
      : kind === 'ending' ? msg('quizEnding') : msg('quizBeginning');
    get('clue').textContent = clue;
    const owner = run;
    choices.forEach((value, i) => {
      const button = elem('button', 'ghost', value);
      button.dir = 'auto';
      button.disabled = answered;
      if (answered && i === expected) button.classList.add('correct');
      else if (i === choice) button.classList.add('missed');
      button.onclick = () => {
        if (owner !== run || index !== run.index || run.choice !== null) return;
        run.choice = i;
        if (i !== expected) return enqueue();
        run.correct++;
        render();
        get('next').focus();
      };
      get('choices').append(button);
    });
    if (!answered) return;
    const right = choice === expected;
    get('result').className = right ? 'correct' : 'missed';
    get('result').textContent = msg(right ? 'quizCorrect' : 'quizWrong', { answer: choices[expected] });
    const evidence = kind === 'after' ? msg('quizFollows') : kind === 'before' ? msg('quizPrecedes')
      : kind === 'meaning' && !right ? msg('quizOtherWord', { word: question.labels[choice] }) : '';
    get('explain').textContent = [evidence, msg('quizExplain', { word: token.raw, meaning })].filter(Boolean).join(' ');
    const { offset } = question;
    get('source').append(sentence.slice(0, offset), elem('mark', '', token.raw), sentence.slice(offset + token.raw.length));
    get('status').textContent = pending ? msg('quizSaving') : status === 'saved' ? msg('quizQueued', { words: word })
      : status === 'changed' ? msg('quizChanged') : status === 'failed' ? msg('quizFailed') : '';
  }

  async function enqueue() {
    const owner = run, question = run.questions[run.index];
    run.status = 'saving';
    render();
    try {
      if (!run.queued.has(question.word)) await save(question.miss);
      if (run !== owner) return;
      run.queued.add(question.word);
      run.status = 'saved';
    } catch (error) {
      if (run !== owner) return;
      run.status = error === 'quizChanged' ? 'changed' : 'failed';
    }
    render();
    get(run.status === 'failed' ? 'retry' : 'next').focus();
  }

  get('retry').onclick = () => { if (run?.status === 'failed') return enqueue(); };
  get('next').onclick = () => {
    if (!run || get('next').hidden) return;
    run.index++;
    run.choice = null;
    run.status = '';
    render();
    get(get('card').hidden ? 'info' : 'task').focus();
  };
  get('queue').onclick = () => { if (run?.queued.size && run.status !== 'saving') return queue(); };
  get('return').onclick = () => { if (run && run.status !== 'saving') resume(); };

  return {
    get active() { return !!run; },
    async start(article) {
      const owner = run = { index: 0, correct: 0, choice: null, queued: new Set() };
      get('panel').hidden = false;
      render();
      get('info').focus();
      const words = localWords(article);
      // A missing pack must not block practice of saved or looked-up words.
      const local = words.length ? await invoke('reading_quiz_glosses', { words }).catch(() => []) : [];
      if (run !== owner) return;
      run.questions = create(article, local || []);
      render();
      if (run.questions.length) get('task').focus();
    },
    close() {
      run = null;
      get('panel').hidden = true;
      get('choices').replaceChildren();
      for (const part of ['info', 'result', 'explain', 'source', 'status', 'clue', 'task']) get(part).textContent = '';
    },
    relabel: render,
  };
};
