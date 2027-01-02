'use strict';

// The native scheduler owns both projections and the setting. The webview
// returns the exact snapshot the learner saw for validation before saving.
window.GlanceCalibration = function ({ $, msg, elem, invoke, midnight, validReviewDays }) {
  const get = part => $('#calibration-' + part);
  const open = get('open'), apply = get('apply'), reset = get('reset');
  const ranges = ['1–2', '3–6', '7–13', '14–29', '30+'];
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const factor = n => (n / 100).toFixed(2);
  const validFactor = n => Number.isInteger(n) && n >= 80 && n <= 120;
  const rate = (hits, total) => total ? Math.round(hits * 1000 / total) / 10 + '%' : '—';
  const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0);
  let snapshot = null, pending = null, notice = '';

  function valid(data) {
    if (!validFactor(data?.current) || !Array.isArray(data.bands) || data.bands.length !== ranges.length ||
        !data.bands.every(row => count(row?.total) && count(row.correct) && row.correct <= row.total)) return false;
    if (data.suggested !== null && (!validFactor(data.suggested) || sum(data.bands, 'total') < 20 ||
        data.bands.filter(band => band.total >= 5).length < 2)) return false;
    return validReviewDays(data.days, 7, 'current') && midnight(Date.parse(data.days[0].date)) === midnight() &&
      data.days.every(row => count(row.suggested) && count(row.reset));
  }

  function row(label, cells) {
    const tr = elem('tr'), heading = elem('th', '', label);
    heading.setAttribute('scope', 'row');
    tr.append(heading, ...cells);
    return tr;
  }

  function workload(label, values) {
    const cells = ['current', 'suggested', 'reset'].map(field => {
      if (field === 'suggested' && snapshot.suggested === null) return elem('td', '', '—');
      const diff = values[field] - values.current;
      const delta = diff ? ' (' + (diff > 0 ? '+' : '') + diff + ')' : '';
      return elem('td', diff ? 'changed' : '', String(values[field]) + delta);
    });
    return row(label, cells);
  }

  function render() {
    const busy = !!pending;
    const stale = notice === 'calibrationChanged' || notice === 'calibrationSaveFailed';
    open.disabled = busy;
    open.textContent = snapshot ? msg('calibrationRefresh') : msg('calibrationOpen');
    open.setAttribute('aria-expanded', String(!!snapshot));
    get('body').hidden = !snapshot;
    apply.disabled = busy || stale || !snapshot?.suggested || snapshot.suggested === snapshot.current;
    reset.disabled = busy || stale || !snapshot || snapshot.current === 100;
    const status = get('status');
    status.classList.toggle('error', stale || notice === 'calibrationLoadFailed');
    status.textContent = busy ? msg(pending.writing ? 'calibrationSaving' : 'calibrationLoading')
      : notice === 'calibrationSaved' ? msg('calibrationSaved', { factor: factor(snapshot.current) })
      : notice ? msg(notice) : '';
    if (!snapshot) return;
    const { bands, days, current, suggested } = snapshot;
    const total = sum(bands, 'total');
    get('summary').textContent = msg('calibrationSummary', {
      factor: factor(current), count: total, rate: rate(sum(bands, 'correct'), total),
    });
    get('advice').textContent = suggested === null ? msg('calibrationInsufficient')
      : suggested === current ? msg('calibrationMatched') : msg('calibrationAdvice', { factor: factor(suggested) });
    get('bands').replaceChildren(...bands.map(({ correct, total }, i) => row(ranges[i], [
      elem('td', '', correct + ' / ' + total), elem('td', '', rate(correct, total)),
    ])));
    get('days').replaceChildren(...days.map(day => workload(day.date, day)));
    get('total').replaceChildren(workload(msg('calibrationTotal'), {
      current: sum(days, 'current'), suggested: sum(days, 'suggested'), reset: sum(days, 'reset'),
    }));
  }

  async function request(action) {
    if (pending) return;
    if ((action === 'apply' && apply.disabled) || (action === 'reset' && reset.disabled)) return;
    const writing = action !== 'read';
    const ticket = pending = { writing, detached: false };
    notice = '';
    render();
    try {
      const result = writing
        ? await invoke('set_review_calibration', { expected: snapshot, reset: action === 'reset' })
        : await invoke('review_calibration');
      if (ticket !== pending || ticket.detached) return;
      if (!valid(result) || (writing && result.current !== (action === 'reset' ? 100 : snapshot.suggested))) {
        throw 'calibrationChanged';
      }
      snapshot = result;
      if (writing) notice = 'calibrationSaved';
    } catch (err) {
      if (ticket !== pending || ticket.detached) return;
      if (!writing) {
        snapshot = null;
        notice = 'calibrationLoadFailed';
      } else {
        notice = err === 'calibrationChanged' ? 'calibrationChanged' : 'calibrationSaveFailed';
      }
    } finally {
      // A pending write still owns the lock after leaving Stats. Never let
      // an old read release the lock or publish a reply on a later visit.
      if (ticket === pending) {
        pending = null;
        render();
      }
    }
  }

  open.onclick = () => request('read');
  apply.onclick = () => request('apply');
  reset.onclick = () => request('reset');
  return {
    refresh() { if (snapshot) return request('read'); },
    relabel: render,
    leave() {
      if (pending?.writing) pending.detached = true;
      else pending = null;
      snapshot = null;
      notice = '';
      render();
    },
  };
};
