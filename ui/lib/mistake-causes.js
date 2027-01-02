'use strict';

// Newest first. A retry has its own outcome and, if missed, an optional new label.
// One correct retry clears only earlier misses for this (word, cause) pair.
(function (root) {
  const labels = {
    spelling: 'causeSpelling', meaning: 'causeMeaning', listening: 'causeListening', context: 'causeContext',
  };
  const kinds = Object.keys(labels);
  const key = 'glance.mistake-causes.v1', limit = 1000;
  const normalize = word => word.trim().replace(/\s+/g, ' ').toLowerCase();
  const label = kind => labels[kind];

  function valid(row) {
    return typeof row?.word === 'string' && !!row.word.trim() &&
      Number.isSafeInteger(row.at) && row.at > 0 && row.at <= 8640000000000000 &&
      (row.cause === null || kinds.includes(row.cause)) &&
      (row.retry === null ? !!row.cause && row.correct === false :
        kinds.includes(row.retry) && typeof row.correct === 'boolean' && !(row.correct && row.cause));
  }

  function summarize(rows, entries) {
    const active = new Set(entries.filter(e => !e.archived && !e.leech_suspended && !(e.stage >= 8))
      .map(e => normalize(e.word)));
    const groups = kinds.map(kind => {
      let count = 0, attempts = 0, improved = 0;
      const cleared = new Set(), open = new Map();
      for (const row of rows) {
        const word = normalize(row.word);
        if (row.retry === kind) {
          attempts++;
          if (row.correct) {
            improved++;
            cleared.add(word);
          }
        }
        if (row.cause !== kind) continue;
        count++;
        if (!cleared.has(word) && active.has(word)) open.set(word, (open.get(word) || 0) + 1);
      }
      const words = [...open.keys()].sort((a, b) => open.get(b) - open.get(a));
      return { kind, count, words, improved, attempts };
    });
    return groups.sort((a, b) => b.count - a.count);
  }

  function create({ $, elem, msg, invoke, show, back, start, locale }) {
    const get = id => $('#cause-' + id);
    let rows, failed = false, current, visibleEntries, revision = 0;
    function load() {
      if (rows) return;
      try {
        const data = JSON.parse(localStorage.getItem(key) ?? '[]');
        if (!Array.isArray(data) || !data.every(valid)) throw new Error();
        rows = data.slice(0, limit);
      } catch {
        rows = [];
        failed = true;
      }
    }
    function save() {
      if (!failed) {
        try { localStorage.setItem(key, JSON.stringify(rows)); }
        catch { failed = true; }
      }
      if (visibleEntries) {
        render(visibleEntries);
        if (failed) get('status').textContent = msg('causeUnsaved');
      }
    }
    function clear() {
      current = null;
      get('bar').hidden = true;
      get('choices').replaceChildren();
    }
    function undo(row) {
      if (current === row) clear();
      if (!row || !rows?.includes(row)) return;
      rows.splice(rows.indexOf(row), 1);
      save();
    }
    // A confirmed grade can arrive after navigation. Preserve later tags and
    // never replace the current question's controls with the old answer.
    function recordRetry(word, correct, retry, at = Date.now()) {
      load();
      const row = { word, correct, retry, cause: null, at };
      const index = rows.findIndex(item => item.at <= at);
      rows.splice(index < 0 ? rows.length : index, 0, row);
      rows.length = Math.min(rows.length, limit);
      save();
      return row;
    }
    function answer(word, correct, retry = null) {
      clear();
      if (!retry && correct) return;
      load();
      const row = current = retry ? recordRetry(word, correct, retry)
        : { word, correct, retry, cause: null, at: Date.now() };
      get('bar').hidden = correct && !failed;
      if (!correct) {
        const buttons = kinds.map(kind => {
          const button = elem('button', 'pill', msg(label(kind)));
          button.setAttribute('aria-pressed', 'false');
          button.onclick = () => {
            if (current !== row) return;
            row.cause = row.cause === kind ? null : kind;
            const index = rows.indexOf(row);
            if (index < 0 && row.cause) rows.unshift(row);
            if (index >= 0 && !row.cause && !retry) rows.splice(index, 1);
            rows.length = Math.min(rows.length, limit);
            save();
            buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(row.cause === kinds[i])));
            relabel();
          };
          return button;
        });
        get('choices').replaceChildren(...buttons);
      }
      relabel();
      return row;
    }

    function relabel() {
      if (!current) return;
      get('notice').textContent = failed ? msg('causeUnsaved') : current.cause ? msg('causeSaved') : '';
      get('question').textContent = current.correct ? '' : msg('causePrompt', { word: current.word });
      Array.from(get('choices').children).forEach((button, i) => { button.textContent = msg(label(kinds[i])); });
    }

    function render(entries) {
      const groups = summarize(rows, entries);
      const total = groups.reduce((n, g) => n + g.count, 0);
      const top = groups.filter(g => g.count === groups[0].count).map(g => msg(label(g.kind))).join(' · ');
      get('weak').textContent = total ? msg('causeWeak', { top, count: total }) : msg('causeEmpty');
      get('list').replaceChildren(...groups.map(({ kind, words, count, attempts, improved }) => {
        const item = elem('section', 'cause-group');
        const name = msg(label(kind)), share = total ? Math.round(count * 100 / total) : 0;
        const meter = elem('progress');
        meter.max = 100;
        meter.value = share;
        meter.setAttribute('aria-label', name);
        const button = elem('button', 'pill primary', msg('causeStart', { name, count: words.length }));
        button.disabled = !words.length;
        button.onclick = () => words.length && start({ cause: kind, words, review: label(kind),
          round: 'cause_round', grade: 'cause_review_grade' });
        item.append(elem('strong', '', msg('causeShare', { name, count, share })), meter,
          elem('small', '', msg('causeGains', { improved, attempts })), button);
        if (words.length) item.append(elem('small', 'cause-words', words.slice(0, 6).join(' · ')));
        return item;
      }));
      const recent = rows.filter(row => row.retry).slice(0, 10);
      get('history').hidden = !recent.length;
      get('records').replaceChildren(...recent.map(row => elem('li', '', [
        new Date(row.at).toLocaleDateString(locale()), msg(label(row.retry)), row.word,
        msg(row.correct ? 'causeRecovered' : 'causeMissed'),
      ].join(' · '))));
    }

    async function open() {
      const ticket = ++revision;
      show();
      load();
      visibleEntries = null;
      get('back').focus();
      get('content').hidden = true;
      get('status').textContent = msg('reviewLoading');
      try {
        const entries = await invoke('lexicon_list');
        if (ticket !== revision) return;
        render(entries);
        visibleEntries = entries;
        get('content').hidden = false;
        get('status').textContent = failed ? msg('causeUnsaved') : '';
      } catch {
        if (ticket === revision) get('status').textContent = msg('reviewLoadFailed');
      }
    }
    $('#lex-causes').onclick = get('refresh').onclick = open;
    get('back').onclick = back;
    return {
      open, answer, recordRetry, undo, clear, relabel, leave() { revision++; visibleEntries = null; },
      beginReturn() { return true; },
      returnFailed() { get('status').textContent = msg('reviewLoadFailed'); },
    };
  }

  const api = { summarize, valid, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceMistakeCauses = api;
})(globalThis);
