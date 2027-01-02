'use strict';

// Native code owns the schedule. Approval carries only the one-use preview ID.
window.GlanceBacklog = function ({ $, elem, msg, invoke, midnight, validReviewDays, refresh }) {
  const panel = $('#stats-backlog'), fields = $('#backlog-fields'), status = $('#backlog-status');
  const limit = $('#backlog-limit'), horizon = $('#backlog-horizon'), preview = $('#backlog-preview');
  const plan = $('#backlog-plan'), rows = $('#backlog-rows'), confirm = $('#backlog-confirm');
  const undo = $('#backlog-undo'), outcome = $('#backlog-outcome');
  let stats = null, pending = null, generation = 0, checking = false, saving = false;
  let error = null, result = null, stale = false;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const validId = id => typeof id === 'string' && !!id;
  const integer = (input, min, max) => {
    const n = Number(input.value);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  function validStats(data) {
    const u = data?.backlog_undo;
    return count(data?.total) && count(data.due) && data.due <= data.total &&
      count(data.daily_goal) && data.daily_goal >= 5 && data.daily_goal <= 100 &&
      (u == null || (validId(u.id) && count(u.restore) && count(u.protected) && u.restore + u.protected > 0));
  }
  function validPlan(p, keep, days) {
    if (!validId(p?.id) || p.limit !== keep || p.ready !== stats.due ||
        p.moved !== p.ready - keep || p.moved <= 0 ||
        !validReviewDays(p.days, days + 1, 'before') ||
        midnight(Date.parse(p.days[0].date)) !== midnight()) return false;
    let total = 0, allocated = 0, lowerRiskAssigned = false;
    for (const [i, d] of p.days.entries()) {
      if (![d.batch, d.after, d.high].every(count) || d.high > d.batch || (lowerRiskAssigned && d.high) ||
          !Array.isArray(d.examples) || d.examples.length !== Math.min(d.batch, 3) ||
          !d.examples.every(w => typeof w === 'string' && w.trim())) return false;
      if (i === 0) {
        if (d.batch !== keep || d.before < p.ready || d.after !== d.before - p.moved) return false;
      } else if (d.after !== d.before + d.batch) return false;
      if (d.batch > d.high) lowerRiskAssigned = true;
      total += d.before;
      allocated += d.batch;
    }
    return allocated === p.ready && total <= stats.total;
  }
  function discard(id) {
    if (validId(id)) invoke('discard_backlog', { id }).catch(() => {});
  }
  function reset() {
    generation++;
    discard(pending?.id);
    pending = null;
    checking = false;
    error = null;
    rows.replaceChildren();
    plan.hidden = confirm.disabled = true;
    preview.setAttribute('aria-expanded', 'false');
  }
  function render() {
    outcome.hidden = !result;
    outcome.textContent = result ? result() : '';
    panel.hidden = !stats;
    if (!stats) return;
    const valid = validStats(stats), busy = saving || checking;
    const keep = integer(limit, 1, 999), days = integer(horizon, 2, 14);
    limit.setAttribute('aria-invalid', String(!keep));
    horizon.setAttribute('aria-invalid', String(!days));
    const empty = valid && !stats.due;
    fields.hidden = $('#backlog-help').hidden = !valid || empty;
    limit.disabled = horizon.disabled = saving || stale;
    preview.disabled = !valid || busy || stale || !keep || !days || stats.due <= keep || !!pending;
    const args = { ready: stats.due, limit: keep, moved: stats.due - keep };
    status.classList.toggle('err', !!error || !valid || (!empty && (!keep || !days)));
    status.textContent = saving ? msg('backlogSaving') : checking ? msg('backlogChecking')
      : error ? error() : !valid ? msg('backlogError') : empty ? msg('backlogEmpty')
      : !keep || !days ? msg('backlogInvalid') : stats.due <= keep
        ? msg('backlogWithin', args) : msg('backlogReady', args);
    const receipt = valid && stats.backlog_undo;
    $('#backlog-history').hidden = !receipt;
    undo.disabled = !receipt?.restore || busy || stale || !!pending;
    $('#backlog-impact').textContent = receipt ? msg('backlogImpact', receipt) : '';
    plan.hidden = !pending;
    confirm.disabled = !pending || busy || stale;
    preview.setAttribute('aria-expanded', String(!!pending));
    if (!pending) return;
    const goal = stats.daily_goal;
    const over = pending.days.filter(d => d.after > goal).length;
    $('#backlog-summary').textContent = msg('backlogSummary', { ...args, goal, over });
    $('#backlog-replace').hidden = !receipt?.restore;
    rows.replaceChildren(...pending.days.map(d => {
      const row = elem('tr', d.after > goal ? 'over' : '');
      const date = elem('th');
      date.setAttribute('scope', 'row');
      date.append(elem('time', '', d.date));
      date.firstElementChild.setAttribute('datetime', d.date);
      if (d.examples.length) date.append(elem('small', '', d.examples.join(' · ')));
      row.append(date);
      for (const value of [d.before, d.batch, d.high, d.after]) row.append(elem('td', '', String(value)));
      return row;
    }));
  }
  function edit() {
    if (saving || stale) return;
    reset();
    result = null;
    render();
  }
  limit.oninput = horizon.oninput = edit;
  function cancel() {
    if (saving || !(pending || checking)) return false;
    edit();
    preview.focus();
    return true;
  }
  $('#backlog-cancel').onclick = cancel;
  preview.onclick = async () => {
    if (!stats || preview.disabled) return;
    const keep = integer(limit, 1, 999), days = integer(horizon, 2, 14);
    if (!keep || !days || keep >= stats.due) return edit();
    const request = ++generation;
    checking = true;
    result = error = null;
    render();
    try {
      const data = await invoke('preview_backlog', { limit: keep, days });
      if (generation !== request) return discard(data?.id);
      if (!validPlan(data, keep, days)) {
        discard(data?.id);
        stale = data?.ready !== stats.due;
        error = stale ? () => msg('backlogChanged') : () => msg('backlogError');
      } else {
        pending = data;
      }
    } catch {
      if (generation === request) error = () => msg('backlogError');
    } finally {
      if (generation === request) {
        checking = false;
        render();
        if (pending) {
          $('#backlog-scroll').scrollTop = 0;
          $('#backlog-cancel').focus();
        }
      }
    }
  };
  async function write(revert) {
    if (!stats || saving || (revert ? undo.disabled : confirm.disabled)) return;
    const receipt = revert ? stats.backlog_undo : pending;
    if (!receipt) return;
    if (!revert && !validPlan(receipt, integer(limit, 1, 999), integer(horizon, 2, 14))) {
      reset();
      stale = true;
      error = () => msg('backlogChanged');
      render();
      return;
    }
    pending = null;
    reset();
    const request = generation;
    saving = true;
    result = null;
    render();
    let saved = false;
    try {
      const { id } = receipt;
      const reply = revert ? await invoke('undo_backlog', { id, expected: receipt.restore })
        : await invoke('apply_backlog', { id });
      saved = true;
      if (generation === request) {
        const verified = revert ? reply?.id === id && reply.restore === receipt.restore && count(reply.protected)
          : reply === receipt.moved;
        if (verified) result = revert ? () => msg('backlogUndone', reply) : () => msg('backlogSaved', receipt);
        else result = () => msg('backlogVerify');
      }
    } catch (err) {
      if (generation === request) {
        stale = err !== 'save';
        error = err === 'save' ? () => msg('backlogSaveError')
          : err === 'stale' ? () => msg('backlogChanged') : () => msg('backlogVerify');
      }
    } finally {
      saving = false;
      if (saved) await refresh();
      render();
    }
  }
  confirm.onclick = () => write(false);
  undo.onclick = () => write(true);
  return {
    load(data) {
      reset();
      stale = false;
      stats = data;
      if (data) {
        limit.value = String(data.daily_goal ?? '');
        horizon.value = '5';
      }
      render();
    },
    leave() { result = null; this.load(null); },
    escape: cancel,
    relabel: render,
  };
};
