'use strict';

window.GlanceArticlePreview = function ({ $, elem, msg, invoke, show, back, rememberWord, locale }) {
  const { analyze, metrics, validRecord, historyLimit } = window.GlanceArticleAnalysis;
  const get = name => $('#article-' + name);
  const input = get('input'), pageSize = 20, storageKey = 'glance.article-preview.v1';
  const selected = new Set(), failures = new Map();
  let active, returning, reading, saving, report, history, page, error, storageError, receipt;
  const busy = () => returning || reading || saving;
  const visible = () => report.rows.slice(page * pageSize, (page + 1) * pageSize);

  function loadHistory() {
    try {
      const rows = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      if (Array.isArray(rows) && rows.every(validRecord)) return rows.slice(0, historyLimit);
    } catch { /* Preserve unreadable data, even after another analysis. */ }
    return null;
  }

  function record(stats) {
    if (!history) return;
    const next = [{ at: Date.now(), ...stats }, ...history].slice(0, historyLimit);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      history = next;
      storageError = null;
    } catch { storageError = 'articleSaveFailed'; }
  }

  function headline(stats) {
    return msg('articleLevel', { level: msg(metrics(stats).level), words: stats.words });
  }

  function breakdown(stats) {
    const values = metrics(stats), line = elem('div', 'article-metrics');
    for (const key of ['articleDensity', 'articleCoverage', 'articleMastery']) {
      line.append(elem('span', '', msg(key, values)));
    }
    return [line, elem('span', 'article-note', msg('articleCounts', stats))];
  }

  function renderHistory() {
    get('retention').textContent = msg('articleRetention', { count: historyLimit });
    get('storage').textContent = storageError ? msg(storageError) : '';
    const list = get('history');
    list.replaceChildren();
    if (!history) return;
    if (!history.length) list.textContent = msg('articleEmpty');
    const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    for (const row of history) {
      const details = elem('details');
      details.append(elem('summary', '', format.format(row.at) + ' · ' + headline(row)), ...breakdown(row));
      list.append(details);
    }
  }

  function controls() {
    const locked = !!busy();
    get('back').disabled = locked;
    get('analyze').disabled = locked;
    input.disabled = locked;
    get('error').textContent = error ? msg(error) : '';
    get('add').disabled = locked || !selected.size;
    if (!report) return;
    get('selected').textContent = msg('articleSelected', { count: selected.size });
    get('toggle').textContent = msg(visible().every(row => selected.has(row.word)) ? 'articleDeselect' : 'articleSelect');
    get('toggle').disabled = locked;
    get('prev').disabled = locked || page === 0;
    get('next').disabled = locked || (page + 1) * pageSize >= report.rows.length;
    for (const field of get('words').querySelectorAll('.article-field')) field.disabled = locked;
  }

  function wordRow({ word, hits }) {
    const item = elem('li'), label = elem('label'), box = elem('input', 'article-field');
    box.type = 'checkbox';
    box.value = word;
    box.checked = selected.has(word);
    box.onchange = () => {
      if (busy()) return;
      if (box.checked) selected.add(word);
      else selected.delete(word);
      controls();
    };
    label.append(box, elem('b', '', word), elem('span', '', msg('articleFrequency', { count: hits })));
    item.append(label);
    const failed = failures.get(word);
    if (failed) {
      if (failed.definition) item.append(elem('span', 'article-note', msg('readerSaveFailed')));
      else {
        const manual = elem('input', 'article-field');
        manual.placeholder = msg('readerManual');
        manual.setAttribute('aria-label', msg('articleMeaning', { word }));
        manual.value = failed.manual;
        manual.oninput = () => { failed.manual = manual.value; };
        item.append(manual);
      }
    }
    return item;
  }

  function renderWords() {
    get('words').replaceChildren(...visible().map(wordRow));
    get('words').scrollTop = 0;
    const pages = Math.ceil(report.rows.length / pageSize);
    get('pages').hidden = pages <= 1;
    get('page').textContent = msg('readerProgress', { page: page + 1, pages });
    controls();
  }

  function render() {
    get('result').hidden = !report;
    if (!report) {
      get('words').replaceChildren();
      return controls();
    }
    const { stats } = report;
    get('summary').replaceChildren(elem('strong', '', headline(stats)), ...breakdown(stats));
    get('heading').textContent = stats.fresh ? msg('articleRank', { count: stats.fresh }) : msg('articleCovered');
    get('list').hidden = !stats.fresh;
    const status = [];
    if (receipt) {
      if (receipt.added) status.push(msg('articleSaved', receipt));
      if (receipt.skipped) status.push(msg('articleSkipped', receipt));
      if (receipt.failed) status.push(msg('articleRetry', { count: receipt.failed }));
    }
    get('status').textContent = status.join(' ');
    renderWords();
  }

  function reset() {
    reading = report = receipt = error = null;
    page = 0;
    failures.clear();
    selected.clear();
  }

  input.oninput = () => {
    if (!busy() && (report || error)) { reset(); render(); }
  };
  get('analyze').onclick = async () => {
    if (!active || busy()) return;
    reset();
    const text = input.value, request = reading = {};
    render();
    try {
      const entries = await invoke('lexicon_list');
      if (request !== reading) return;
      report = { text, entries, ...analyze(text, entries) };
      record(report.stats);
      renderHistory();
    } catch (err) {
      if (request !== reading) return;
      error = ['readerInvalid', 'readerTooLarge'].includes(err) ? err : 'articleLoadFailed';
    }
    reading = null;
    render();
    (report ? get('summary') : input).focus();
  };

  get('prev').onclick = () => { if (report && !busy() && page > 0) { page--; renderWords(); } };
  get('next').onclick = () => {
    if (report && !busy() && (page + 1) * pageSize < report.rows.length) { page++; renderWords(); }
  };
  get('toggle').onclick = () => {
    if (!report || busy()) return;
    const rows = visible(), all = rows.every(row => selected.has(row.word));
    for (const { word } of rows) {
      if (all) selected.delete(word);
      else selected.add(word);
    }
    renderWords();
  };

  get('add').onclick = async () => {
    if (!active || busy() || !report || !selected.size) return;
    const current = report, batch = current.rows.filter(row => selected.has(row.word));
    const operation = { writing: false };
    saving = operation;
    controls();
    let added = 0, skipped = 0;
    try {
      for (const [i, { word, token }] of batch.entries()) {
        // Stop before the next lookup or write if another view has taken over.
        if (report !== current) return;
        get('status').textContent = msg('articleSaving', { word, index: i + 1, total: batch.length });
        const previous = failures.get(word);
        let definition = previous?.definition || previous?.manual.trim();
        try {
          if (!definition) {
            const value = await invoke('reading_lookup', { word });
            if (report !== current) return;
            if (typeof value !== 'string' || !value.trim()) throw 'readerLookupFailed';
            definition = value.trim();
          }
          const sentence = window.GlanceArticle.context(current.text, token);
          operation.writing = true;
          const saved = await invoke('add_reading_word', { word, definition, sentence });
          if (saved?.entry?.word !== word || typeof saved.added !== 'boolean') throw 'readerSaveFailed';
          rememberWord(word);
          if (report !== current) return;
          current.entries.push(saved.entry);
          if (saved.added) added++;
          else skipped++;
          selected.delete(word);
          failures.delete(word);
        } catch {
          if (report !== current) return;
          failures.set(word, { definition, manual: '' });
        } finally {
          operation.writing = false;
        }
      }
      // Reclassify once per batch, including newly covered inflected forms.
      Object.assign(current, analyze(current.text, current.entries));
      const remaining = new Set(current.rows.map(row => row.word));
      for (const word of failures.keys()) {
        if (!remaining.has(word)) {
          failures.delete(word);
          selected.delete(word);
        }
      }
      receipt = { added, skipped, failed: selected.size };
      const first = current.rows.findIndex(row => selected.has(row.word));
      page = first < 0 ? 0 : Math.floor(first / pageSize);
    } finally {
      if (saving === operation) {
        saving = null;
        if (active) controls();
      }
    }
    render();
    get('status').focus();
  };

  $('#lex-article').onclick = () => {
    active = true;
    returning = false;
    reset();
    history = loadHistory();
    storageError = history ? null : 'articleReadFailed';
    show();
    renderHistory();
    render();
    input.focus();
  };
  get('back').onclick = () => back();
  return {
    beginReturn() {
      if (busy()) return false;
      returning = true;
      controls();
      return true;
    },
    returnFailed() {
      returning = false;
      error = 'sentenceReturnFailed';
      controls();
      get('back').focus();
    },
    leave() {
      active = returning = false;
      // A detached lookup cannot write after reset. Keep the lock only for a
      // native save that was already submitted and might change the Wordbook.
      if (!saving?.writing) saving = null;
      reset();
      input.value = '';
      get('words').replaceChildren();
      get('status').textContent = '';
    },
    relabel() { if (active) { renderHistory(); render(); } },
  };
};
