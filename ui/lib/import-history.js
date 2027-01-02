'use strict';

// Local wordbook receipts are independent of translation history. Never pass
// rendered words back as instructions for undo. Native code owns the snapshots.
window.GlanceImportHistory = function ({ $, elem, msg, invoke, locale, busy, begin, commit }) {
  const trigger = $('#lex-import-history'), panel = $('#batch-history');
  const list = $('#batch-list'), back = $('#batch-back'), details = $('#batch-details');
  const preview = $('#batch-preview'), confirm = $('#batch-confirm'), undo = $('#batch-undo');
  const status = $('#batch-status'), items = $('#batch-items'), pages = $('#batch-pages');
  const prev = $('#batch-prev'), next = $('#batch-next');
  let generation = 0, rows = [], selected = null, page = null, impact = null, notice;
  const count = n => Number.isSafeInteger(n) && n >= 0;

  function validImpact(data, words) {
    if (!data) return false;
    const counts = [data.remove, data.restore, data.reviewed, data.edited, data.missing];
    return counts.every(count) && counts.reduce((n, v) => n + v, 0) === words;
  }
  function validInfo(row) {
    return row && count(row.id) && row.id > 0 && count(row.time) && row.time <= 253402300799 &&
      ['csv', 'tsv', 'json', 'paste', 'merge'].includes(row.source) &&
      [row.added, row.merged, row.skipped, row.invalid, row.words].every(count) &&
      row.words > 0 && row.words <= row.added + row.merged && typeof row.closed === 'boolean' &&
      (row.undone === null || validImpact(row.undone, row.words));
  }
  function label(row) {
    const source = row.source === 'merge' ? msg('bookMerge')
      : row.source === 'paste' ? msg('batchPaste') : msg('batchFile', { format: row.source.toUpperCase() });
    const time = new Date(row.time * 1000).toLocaleString(locale());
    return msg('batchLabel', { id: row.id, source, time });
  }
  function say(getText, error = false) {
    notice = getText;
    status.textContent = notice?.() ?? '';
    status.classList.toggle('err', error);
  }
  function resetPreview() {
    impact = null;
    confirm.hidden = undo.disabled = true;
    $('#batch-impact').textContent = '';
  }
  function close() {
    generation++;
    resetPreview();
    rows = [];
    page = selected = null;
    panel.hidden = details.hidden = back.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    list.replaceChildren();
    items.replaceChildren();
    say(null);
  }
  function dismiss() {
    close();
    trigger.focus();
  }
  function renderList() {
    list.replaceChildren(...rows.map(row => {
      const item = elem('li');
      const button = elem('button', 'ghost');
      button.append(elem('strong', '', label(row)), elem('span', '', msg('batchTotals', row)));
      if (row.undone || row.closed) button.append(elem('span', '', msg(row.undone ? 'batchUndone' : 'batchClosed')));
      button.setAttribute('aria-controls', 'batch-details');
      button.onclick = () => {
        if (!panel.hidden && !list.hidden && rows.includes(row)) return readPage(row, 0);
      };
      item.append(button);
      return item;
    }));
  }
  function showList() {
    generation++;
    resetPreview();
    page = selected = null;
    items.replaceChildren();
    details.hidden = back.hidden = true;
    list.hidden = false;
    renderList();
    say(() => msg(rows.length ? 'batchOnlyLatest' : 'batchEmpty'));
    panel.scrollTop = 0;
  }
  async function open() {
    if (busy()) return;
    begin();
    panel.hidden = false;
    list.hidden = true;
    trigger.setAttribute('aria-expanded', 'true');
    say(() => msg('batchLoading'));
    $('#batch-close').focus();
    const request = ++generation;
    try {
      const result = await invoke('wordbook_import_history');
      if (request !== generation) return;
      if (!Array.isArray(result) || !result.every((row, i) => validInfo(row) && (!i || result[i - 1].id > row.id))) {
        throw new Error();
      }
      rows = result;
      showList();
    } catch {
      if (request === generation) say(() => msg('batchFailed'), true);
    }
  }
  function renderPage() {
    const { offset, total } = page;
    const end = offset + page.items.length;
    $('#batch-heading').textContent = label(selected);
    $('#batch-counts').textContent = msg('batchTotals', selected);
    $('#batch-state').textContent = selected.undone ? msg('batchResult', selected.undone)
      : selected.closed ? msg('batchClosed') : selected !== rows[0] ? msg('batchOnlyLatest') : '';
    items.replaceChildren(...page.items.map(data => {
      const item = elem('li');
      item.append(elem('bdi', '', data.word));
      if (data.action === 'reviewed') item.append(elem('small', '', msg('batchReviewed')));
      if (data.action === 'edited') item.append(elem('small', '', msg('batchEdited')));
      if (data.action === 'missing') item.append(elem('small', '', msg('batchMissing')));
      item.append(elem('span', '', msg(data.before === null ? 'batchAdded' : 'batchMerged', data)));
      if (data.versions?.length === 2) {
        const schedules = data.versions.map(v => msg('mergeSchedule', {
          ...v, due: v.due ? new Date(v.due * 1000).toLocaleString(locale()) : '—',
        }));
        item.append(elem('span', '', schedules.join(' → ')));
      }
      return item;
    }));
    $('#batch-range').textContent = msg('batchRange', { from: offset + 1, to: end, total });
    if (impact) $('#batch-impact').textContent = msg('batchImpact', impact);
  }
  async function readPage(row, offset) {
    if (busy() || panel.hidden) return;
    const request = ++generation;
    resetPreview();
    list.hidden = details.hidden = preview.hidden = true;
    back.hidden = false;
    page = null;
    selected = row;
    say(() => msg('batchLoading'));
    try {
      const data = await invoke('wordbook_import_details', { id: row.id, offset });
      if (request !== generation) return;
      if (data?.offset !== offset || data.total !== row.words || !Array.isArray(data.items) ||
          !data.items.length || data.items.length + offset > row.words ||
          !data.items.every(x => x && typeof x.word === 'string' && typeof x.after === 'string' &&
            (x.before === null || typeof x.before === 'string'))) throw new Error();
      page = data;
      renderPage();
      details.hidden = false;
      preview.hidden = row !== rows[0] || row.closed || !!row.undone;
      preview.disabled = false;
      prev.disabled = !offset;
      next.disabled = offset + data.items.length >= data.total;
      pages.hidden = prev.disabled && next.disabled;
      say(null);
      panel.scrollTop = 0;
      (offset ? next.disabled ? prev : next : preview.hidden ? back : preview).focus();
    } catch (err) {
      if (request === generation) say(() => msg(err === 'expired' ? 'batchChanged' : 'batchFailed'), true);
    }
  }
  preview.onclick = async () => {
    if (!page || preview.hidden || preview.disabled || busy()) return;
    const request = ++generation;
    preview.disabled = true;
    say(() => msg('batchLoading'));
    try {
      const data = await invoke('preview_import_undo', { id: selected.id });
      if (request !== generation) return;
      if (data?.id !== selected.id || !validImpact(data, selected.words) ||
          typeof data.revision !== 'string' || !data.revision) throw new Error();
      impact = data;
      $('#batch-impact').textContent = msg('batchImpact', data);
      preview.hidden = true;
      confirm.hidden = false;
      undo.disabled = !data.remove && !data.restore;
      say(undo.disabled ? () => msg('batchNoUndo') : null);
      $('#batch-cancel').focus();
    } catch (err) {
      if (request !== generation) return;
      preview.disabled = err === 'expired';
      say(() => msg(err === 'expired' ? 'batchChanged' : 'batchFailed'), true);
    }
  };
  $('#batch-cancel').onclick = () => {
    if (!impact) return;
    resetPreview();
    say(null);
    preview.hidden = preview.disabled = false;
    preview.focus();
  };
  undo.onclick = () => {
    if (!impact || undo.disabled || confirm.hidden || busy()) return;
    const { id, revision } = impact;
    resetPreview();
    return commit({ id, revision });
  };
  trigger.onclick = () => panel.hidden ? open() : dismiss();
  $('#batch-refresh').onclick = open;
  $('#batch-close').onclick = dismiss;
  back.onclick = () => {
    if (back.hidden || panel.hidden) return;
    const index = rows.indexOf(selected);
    showList();
    list.children[index]?.firstElementChild.focus();
  };
  prev.onclick = () => page && !prev.disabled && readPage(selected, Math.max(0, page.offset - 20));
  next.onclick = () => page && !next.disabled && readPage(selected, page.offset + page.items.length);
  return {
    close,
    escape() {
      if (panel.hidden) return false;
      if (impact) $('#batch-cancel').click();
      else if (!back.hidden) back.click();
      else dismiss();
      return true;
    },
    relabel() {
      if (panel.hidden) return;
      status.textContent = notice?.() ?? '';
      if (!list.hidden) renderList();
      if (page) renderPage();
    },
  };
};
