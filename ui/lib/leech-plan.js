'use strict';

window.GlanceLeechPlan = function ({ $, elem, msg, invoke, show, back, start, queue, locale }) {
  const get = id => $('#leech-' + id);
  const count = n => Number.isSafeInteger(n) && n >= 0;
  let page, pending;

  function valid(item) {
    const marker = item?.marker;
    return typeof marker?.word === 'string' && marker.word.trim() &&
      [marker.added, marker.due, marker.reviews, item.lapses, item.interval_setbacks, item.correct_streak].every(count) &&
      count(item.last_forgot) && item.last_forgot > 0 && item.last_forgot <= 8640000000000 &&
      Number.isFinite(item.interval_days) && item.interval_days >= 0 &&
      typeof item.suspended === 'boolean' && typeof item.gloss === 'string' && typeof item.note === 'string';
  }

  function confirmed(before, action, result) {
    if (!valid(result)) return false;
    const a = before.marker, b = result.marker;
    if (a.word !== b.word || a.added !== b.added || a.reviews !== b.reviews ||
        result.lapses !== before.lapses || result.last_forgot !== before.last_forgot ||
        result.interval_setbacks !== before.interval_setbacks) return false;
    if (typeof action === 'object') return result.note === action.note.trim() &&
      result.suspended === before.suspended && b.due === a.due;
    if (result.note !== before.note || result.suspended !== (action === 'suspend')) return false;
    return action === 'relearn' ? result.interval_days === 0 && result.correct_streak === 0
      : result.interval_days === before.interval_days && result.correct_streak === before.correct_streak;
  }

  function controls() {
    const { rows, loading, returning, saving, stale } = page;
    const busy = returning || saving;
    get('back').disabled = busy;
    get('queue').disabled = get('refresh').disabled = busy || loading;
    get('start').disabled = busy || loading || stale || !rows.some(row => !row.item.suspended);
    for (const row of rows) {
      row.note.disabled = row.toggle.disabled = busy || stale;
      row.reset.disabled = busy || stale || row.item.suspended;
      row.save.disabled = busy || stale || row.item.note === row.note.value;
    }
  }

  function render() {
    const { rows, loading, failed, saving, notice, error } = page;
    const paused = rows.filter(row => row.item.suspended).length;
    get('summary').textContent = loading || failed ? '' : !rows.length ? msg('leechEmpty')
      : msg('leechSummary', { active: rows.length - paused, paused });
    get('status').textContent = loading ? msg('reviewLoading') : saving ? msg('leechSaving') : notice?.() || '';
    get('status').classList.toggle('error', !!error);
    const date = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    for (const row of rows) {
      const { item, details, progress, evidence, note, save, reset, toggle } = row;
      const { word } = item.marker;
      details.classList.toggle('paused', item.suspended);
      const streak = msg('wrongBookStreak', { count: item.correct_streak });
      progress.textContent = (item.suspended ? msg('leechPaused') + ' · ' : '') + streak;
      evidence.textContent = msg('leechEvidence', {
        misses: item.lapses, drops: item.interval_setbacks, date: date.format(item.last_forgot * 1000),
      }) + ' · ' + msg('leechInterval', { days: Number(item.interval_days.toFixed(2)) });
      note.setAttribute('aria-label', msg('leechNote', { word }));
      note.placeholder = msg('noteHint');
      save.textContent = msg('leechSaveNote');
      reset.textContent = msg('leechRelearn');
      toggle.textContent = item.suspended ? msg('leechResume') : msg('leechSuspend');
    }
    controls();
  }

  function makeRow(item, index) {
    const details = elem('details', 'leech-item');
    details.open = index === 0;
    const summary = elem('summary');
    const progress = elem('span', 'leech-progress');
    const evidence = elem('span', 'leech-evidence');
    summary.append(elem('strong', '', item.marker.word), progress, evidence);
    const note = elem('textarea', 'leech-note');
    note.rows = 2;
    note.value = item.note;
    const actions = elem('div', 'reader-actions');
    const save = elem('button', 'ghost leech-save');
    const reset = elem('button', 'ghost leech-reset');
    const toggle = elem('button', 'ghost leech-toggle');
    actions.append(save, reset, toggle);
    details.append(summary, elem('p', '', item.gloss), note, actions);
    const row = { item, details, progress, evidence, note, save, reset, toggle };
    note.oninput = () => { if (page) controls(); };
    save.onclick = () => edit(row, { note: note.value }, save);
    reset.onclick = () => edit(row, 'relearn', reset);
    toggle.onclick = () => edit(row, row.item.suspended ? 'resume' : 'suspend', toggle);
    return row;
  }

  async function edit(row, action, button) {
    if (!page?.rows.includes(row) || button.disabled) return;
    const owner = page, check = row.item, word = check.marker.word;
    page.saving = true;
    page.error = false;
    render();
    try {
      pending = invoke('leech_edit', { check, action });
      const updated = await pending;
      if (page !== owner) return;
      if (!confirmed(check, action, updated)) throw 'leechSaveFailed';
      row.item = updated;
      // A schedule change must not replace a mnemonic being drafted.
      if (typeof action === 'object') row.note.value = updated.note;
      page.notice = () => typeof action === 'object' ? msg('leechSaved', { word })
        : updated.suspended ? msg('leechSuspended', { word }) : msg('leechDue', { word });
    } catch (error) {
      if (page !== owner) return;
      page.error = true;
      page.stale = error === 'leechChanged';
      page.notice = () => error === 'leechChanged' ? msg('leechChanged')
        : error === 'leechNoteInvalid' ? msg('leechNoteInvalid') : msg('leechSaveFailed');
    } finally {
      pending = null;
      if (page === owner) {
        page.saving = false;
        render();
        (page.stale ? get('refresh') : button.disabled ? row.note : button).focus();
      }
    }
  }

  async function open() {
    const owner = page = { loading: true, rows: [], returning: false, saving: false, stale: false };
    show();
    get('items').replaceChildren();
    render();
    get('back').focus();
    // A write may still be in flight after a shortcut to Settings. Wait for
    // it before reading the new snapshot, without reusing the old page.
    if (pending) await pending.catch(() => {});
    if (owner !== page) return;
    try {
      const items = await invoke('leech_plan');
      if (owner !== page) return;
      if (!Array.isArray(items) || !items.every(valid)) throw new Error();
      page.rows = items.map(makeRow);
      get('items').replaceChildren(...page.rows.map(row => row.details));
    } catch {
      if (owner !== page) return;
      page.failed = page.error = true;
      page.notice = () => msg('leechLoadFailed');
    }
    page.loading = false;
    render();
    if (!page.returning) get(page.failed ? 'refresh' : get('start').disabled ? 'back' : 'start').focus();
  }

  $('#lex-leech').onclick = open;
  get('back').onclick = () => back();
  get('refresh').onclick = () => { if (page && !get('refresh').disabled) return open(); };
  get('queue').onclick = () => { if (page && !get('queue').disabled) return queue(); };
  get('start').onclick = () => { if (page && !get('start').disabled) return start(); };
  return {
    open,
    relabel: render,
    beginReturn() {
      if (!page || page.returning || page.saving) return false;
      page.returning = true;
      controls();
      return true;
    },
    returnFailed() {
      page.returning = false;
      page.error = true;
      page.notice = () => msg('sentenceReturnFailed');
      render();
    },
    leave() {
      page = null;
      get('items').replaceChildren();
      get('status').textContent = get('summary').textContent = '';
    },
  };
};
