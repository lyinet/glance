'use strict';

window.GlanceConfusion = function ({ mistakes, $, elem, msg, invoke, show, back, entries, queue }) {
  const { discover, questions, contrast, context, grade, validRecord } = window.GlanceConfusionPairs;
  const storageKey = 'glance.confusion.v1';
  const get = name => $('#confusion-' + name);
  const label = kind => kind === 'sound' ? msg('confusionSound') : msg('confusionShape');
  const queued = new Set();
  let pairs, tasks, index, correct, choice, state, active, returning, failedBack, changed;
  let records, streak, storageError, unreadable;
  const locked = () => !active || returning || state === 'saving';
  const current = () => tasks?.[index];

  function record(result) {
    streak = result.streak;
    if (streak === null) return;
    records = result.records;
    if (unreadable) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(records));
      storageError = false;
    } catch { storageError = true; }
  }

  function loadPairs() {
    storageError = unreadable = false;
    records = [];
    try {
      const data = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      if (!Array.isArray(data) || !data.every(validRecord)) throw new Error();
      records = data;
    } catch { storageError = unreadable = true; }
    refreshPairs();
  }

  function refreshPairs() {
    const found = discover(entries(), records);
    pairs = found.pairs;
    // Ignore retired and recreated cards. Never use a saved meaning as a prompt.
    records = found.pending.map(({ a, b, kind, streak }) => ({
      words: [a.key, b.key], added: [a.snapshot.marker.added, b.snapshot.marker.added], kind, streak,
    }));
  }

  function comparison(card, other) {
    const [before, diff, after] = contrast(card.word, other.word);
    const item = elem('div'), name = elem('strong');
    name.lang = 'en';
    name.append(elem('span', '', before), elem('mark', '', diff), elem('span', '', after));
    item.append(name);
    if (card.ipa) item.append(elem('span', 'confusion-note', '/' + card.ipa + '/'));
    item.append(elem('div', '', card.clue));
    const example = context(card, other);
    const sentence = elem('p', 'confusion-example', example?.sentence ||
      msg('confusionFallback', { word: card.word, clue: card.clue }));
    if (example) sentence.lang = 'en';
    item.append(sentence);
    return item;
  }

  function render() {
    if (!active) return;
    const q = current(), finished = tasks && !q;
    const busy = locked();
    for (const name of ['back', 'queue', 'start', 'next', 'retry', 'again']) get(name).disabled = busy;
    get('start').hidden = !!tasks || !pairs.length;
    get('again').hidden = !finished || changed;
    get('retry').hidden = state !== 'failed';
    get('next').hidden = !choice || state === 'failed';
    get('card').hidden = !q;
    get('pairs').hidden = !!tasks || !pairs.length;
    get('weak').hidden = !!q && !choice;
    get('list').replaceChildren(...records.map(row => elem('li', '',
      msg('confusionStreak', { pair: row.words.join(' / '), count: row.streak }))));
    get('clean').hidden = !!records.length || unreadable;
    get('notice').textContent = storageError ? msg('confusionStorage') :
      streak === 3 ? msg('confusionRemoved') : '';
    get('info').textContent = !pairs.length ? msg('confusionEmpty') :
      !tasks ? msg('confusionPreview', { count: pairs.length }) :
      finished ? msg('quizScore', { correct, total: tasks.length }) :
        msg('quizProgress', { current: index + 1, total: tasks.length, correct });
    const status = [];
    if (failedBack) status.push(msg('sentenceReturnFailed'));
    if (state === 'saving') status.push(msg('confusionSaving'));
    if (state === 'failed') status.push(msg('confusionFailed'));
    if (state === 'changed' || (finished && changed)) status.push(msg('confusionChanged'));
    if ((finished && queued.size) || state === 'saved') {
      status.push(msg('quizQueued', { words: finished ? [...queued].join(' · ') : [q.target.word, q.other.word].join(' · ') }));
    }
    get('status').textContent = status.join(' ');
    if (!tasks) {
      get('pairs').replaceChildren(...pairs.map(({ a, b, kind }) => {
        const item = elem('li');
        const details = elem('details'), compare = elem('div', 'confusion-grid');
        compare.append(comparison(a, b), comparison(b, a));
        details.append(elem('summary', '', a.word + ' / ' + b.word + ' · ' + label(kind)), compare);
        item.append(details);
        return item;
      }));
    }
    if (!q) return;
    get('kind').textContent = label(q.kind);
    get('prompt').textContent = msg('confusionPrompt', { clue: q.target.clue });
    const example = context(q.target, q.other);
    get('blank').lang = example ? 'en' : document.documentElement.lang;
    get('blank').textContent = example?.blank || msg('confusionFallback', { word: '____', clue: q.target.clue });
    get('options').replaceChildren(...q.options.map(card => {
      const button = elem('button', 'pill', card.word);
      button.lang = 'en';
      button.disabled = busy || !!choice;
      if (choice && card === q.target) button.classList.add('correct');
      if (choice && card !== q.target && card === choice) button.classList.add('missed');
      button.onclick = () => {
        if (locked() || q !== current() || choice) return;
        choice = card;
        const result = grade(records, q, choice);
        mistakes.answer(q.target.word, result.right);
        if (!result.right) return enqueue(q);
        record(result);
        correct++;
        render();
        get('next').focus();
      };
      return button;
    }));
    get('answer').textContent = !choice ? '' :
      msg(choice === q.target ? 'quizCorrect' : 'quizWrong', { answer: q.target.word });
    get('compare').replaceChildren(...(choice ? [
      comparison(q.target, q.other), comparison(q.other, q.target),
    ] : []));
    get('next').textContent = index + 1 === tasks.length ? msg('quizResults') : msg('collocationNext');
  }

  async function enqueue(q) {
    state = 'saving';
    render();
    const target = q.target.snapshot, other = q.other.snapshot;
    // Settings can close the exercise while the native write is in flight.
    // Capture this attempt before leave() clears the selection.
    const attempt = grade(records, q, choice);
    try {
      const receipt = await invoke('queue_confusion_miss', { target, other });
      if (!Array.isArray(receipt) || receipt.length !== 2) throw new Error();
      const cards = [q.target, q.other];
      for (const [i, item] of cards.entries()) {
        const { word, added, due, reviews } = item.snapshot.marker;
        const m = receipt[i];
        if (m?.word !== word || m.added !== added || m.reviews !== reviews ||
            !Number.isSafeInteger(m.due) || m.due < 0 ||
            m.due > due || m.due > Math.floor(Date.now() / 1000)) throw new Error();
      }
      record(attempt);
      if (q !== current()) return finishDetached();
      for (const [i, item] of cards.entries()) {
        item.snapshot = { ...item.snapshot, marker: receipt[i] };
        queued.add(item.word);
      }
      state = 'saved';
    } catch (error) {
      if (q !== current()) return finishDetached();
      state = error === 'confusionChanged' ? 'changed' : 'failed';
      if (state === 'changed') changed = true;
    }
    render();
    get(state === 'failed' ? 'retry' : 'next').focus();
  }

  function finishDetached() {
    state = null;
    if (!active) return;
    // Reentry shows a fresh preview, never the previous question or its focus.
    refreshPairs();
    render();
  }

  function next() {
    choice = state = streak = null;
    render();
    (current() ? get('options').firstElementChild : get('info')).focus();
  }

  function start() {
    if (locked() || current() || !pairs.length || changed) return;
    tasks = questions(pairs);
    index = correct = 0;
    queued.clear();
    next();
  }

  $('#lex-confusion').onclick = () => {
    active = true;
    changed = failedBack = returning = false;
    tasks = choice = streak = null;
    // Keep the preview locked until the previous attempt has settled.
    if (state === 'saving') refreshPairs();
    else {
      state = null;
      loadPairs();
    }
    show();
    render();
    get(locked() ? 'info' : pairs.length ? 'start' : 'back').focus();
  };
  get('back').onclick = () => back();
  get('queue').onclick = () => { if (!locked()) return queue(); };
  get('start').onclick = get('again').onclick = start;
  get('retry').onclick = () => { if (!locked() && state === 'failed') return enqueue(current()); };
  get('next').onclick = () => {
    if (locked() || !choice || state === 'failed') return;
    index++;
    next();
  };
  return {
    beginReturn() {
      if (locked()) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() { returning = false; failedBack = true; render(); },
    leave() { active = false; tasks = pairs = choice = null; queued.clear(); },
    relabel: render,
  };
};
