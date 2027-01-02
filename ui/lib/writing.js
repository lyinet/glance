'use strict';

window.GlanceWriting = function ({ mistakes, $, elem, msg, invoke, show, back, entries, queue, locale }) {
  const { check, targets } = window.GlanceWritingChecks;
  const get = id => $('#writing-' + id);
  const input = get('input');
  const storageKey = 'glance.writing.v1';
  let session = 0, active = false, loading, saving, returning, failedBack, failedLoad;
  let pools, source, index, attempt, history, unreadable;

  function readHistory() {
    unreadable = false;
    try {
      const rows = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (!Array.isArray(rows)) throw new Error();
      return rows.slice(0, 100).filter(row => row && typeof row.word === 'string' &&
        typeof row.sentence === 'string' && row.sentence.length <= 500 &&
        Number.isSafeInteger(row.at) && row.at > 0 && row.at < 8640000000000000);
    } catch {
      unreadable = true;
      return [];
    }
  }

  function feedback(word, result) {
    const { form, count, length, capital, punctuation, spelling } = result;
    const line = (ok, text) => elem('li', ok ? 'ok' : 'revise', (ok ? '✓ ' : '△ ') + text);
    return [
      line(form, form ? msg('writingForm', { form }) : msg('writingMissing', { word })),
      line(length, length ? msg('writingLength', { count }) :
        count < 5 ? msg('writingShort', { count }) : msg('writingLong', { count })),
      line(capital, capital ? msg('writingCapital') : msg('writingCapitalize')),
      line(punctuation, punctuation ? msg('writingPunctuation') : msg('writingPunctuate')),
      line(!spelling.length, spelling.length ? msg('writingTypos', { words: spelling.join(', ') }) : msg('writingSpelling')),
    ];
  }

  function renderHistory() {
    const list = get('history');
    list.replaceChildren();
    if (!history.length) {
      list.textContent = unreadable ? msg('writingReadFailed') : msg('writingNoHistory');
      return;
    }
    const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    for (const { word, sentence, at } of history) {
      const details = elem('details');
      const summary = elem('summary', '', word + ' · ' + format.format(at) + ' · ' + sentence);
      const rows = elem('ul');
      details.ontoggle = () => {
        if (details.open && !rows.children.length) rows.append(...feedback(word, check(word, sentence)));
      };
      details.append(summary, rows);
      list.append(details);
    }
  }

  function render() {
    if (!active) return;
    const entry = pools[source][index];
    const locked = saving || returning;
    get('back').disabled = get('queue').disabled = locked;
    for (const key of ['today', 'book']) {
      get(key).disabled = loading || locked || !pools[key].length;
      get(key).setAttribute('aria-pressed', String(key === source));
    }
    get('info').textContent = loading ? msg('reviewLoading') : !entry ? msg('writingEmpty') :
      failedLoad ? msg('writingLoadFailed') : !pools.today.length ? msg('writingNoQueue') : '';
    get('card').hidden = !entry;
    get('word').textContent = entry?.word || '';
    get('meaning').textContent = entry?.gloss || entry?.definition || '';
    input.disabled = locked || !entry;
    get('next').disabled = locked || pools[source].length < 2;
    const complete = attempt?.saved && (attempt.result.form || attempt.queued || attempt.stale);
    get('check').disabled = input.disabled || !input.value.trim() || input.value.length > 500 || !!complete;
    get('feedback').replaceChildren(...(attempt ? feedback(entry.word, attempt.result) : []));
    const status = [];
    if (attempt) {
      status.push(attempt.saved ? msg('writingSaved') : msg('writingSaveFailed'));
      if (!attempt.result.form) status.push(saving ? msg('quizSaving') :
        attempt.queued ? msg('quizQueued', { words: entry.word }) :
        attempt.stale ? msg('writingChanged') : msg('writingQueueFailed'));
    }
    if (failedBack) status.push(msg('sentenceReturnFailed'));
    get('status').textContent = status.join(' ');
  }

  function select(key, position = 0) {
    source = key;
    index = position;
    input.value = '';
    attempt = null;
    render();
    if (pools[key].length) input.focus();
    else get('back').focus();
  }

  async function open() {
    const id = ++session;
    active = loading = true;
    saving = returning = failedBack = failedLoad = false;
    pools = { book: [], today: [] };
    history = readHistory();
    show();
    select('today');
    renderHistory();
    let items = [];
    try {
      const data = await invoke('echo_today');
      if (!Array.isArray(data?.items)) throw new Error();
      items = data.items;
    } catch {
      if (id === session) failedLoad = true;
    }
    if (id !== session) return;
    pools = targets(entries(), items);
    loading = false;
    select(pools.today.length ? 'today' : 'book');
  }

  async function submit() {
    if (!active || get('check').disabled || saving || returning) return;
    const id = session, entry = pools[source][index];
    const { word, added, due, reviews } = entry;
    const sentence = input.value.trim();
    if (!attempt) {
      attempt = { row: { word, sentence, at: Date.now() }, result: check(word, sentence) };
      mistakes.answer(word, !!attempt.result.form);
    }
    if (!attempt.saved) {
      try {
        const previous = readHistory();
        if (unreadable) throw new Error();
        const next = [attempt.row, ...previous].slice(0, 100);
        localStorage.setItem(storageKey, JSON.stringify(next));
        history = next;
        attempt.saved = true;
        renderHistory();
      } catch {
        attempt.saved = false;
      }
    }
    saving = !attempt.result.form && !attempt.queued && !attempt.stale;
    render();
    if (!saving) return;
    try {
      const marker = { word, added, due, reviews };
      const receipt = await invoke('queue_writing_miss', { marker });
      if (id !== session) return;
      if (receipt?.word !== word || receipt.added !== added || receipt.reviews !== reviews ||
          !Number.isSafeInteger(receipt.due) || receipt.due < 0 || receipt.due > due) throw new Error();
      attempt.queued = true;
      entry.due = receipt.due;
      if (!pools.today.includes(entry)) pools.today.push(entry);
    } catch (error) {
      if (id === session) attempt.stale = error === 'writingChanged';
    } finally {
      if (id === session) {
        saving = false;
        render();
      }
    }
  }

  $('#lex-writing').onclick = open;
  get('back').onclick = () => back();
  get('queue').onclick = () => queue();
  for (const key of ['today', 'book']) get(key).onclick = () => {
    if (!get(key).disabled && key !== source) select(key);
  };
  get('next').onclick = () => {
    if (!get('next').disabled) select(source, (index + 1) % pools[source].length);
  };
  get('check').onclick = submit;
  input.oninput = () => {
    if (saving || returning) return;
    if (attempt && attempt.row.sentence !== input.value.trim()) attempt = null;
    render();
  };

  return {
    beginReturn() {
      if (returning || saving) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() { returning = false; failedBack = true; render(); },
    leave() { active = false; session++; },
    relabel() { if (active) { render(); renderHistory(); } },
  };
};
