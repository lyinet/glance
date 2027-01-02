'use strict';

window.GlanceRetention = function ({ $, msg, elem, midnight, validReviewDays, renderStatsDays }) {
  const panel = $('#retention'), bands = $('#mastery-bands'), list = $('#risk-days');
  const windows = [7, 14, 30];
  let snapshot = null, length = 7;

  function valid({ total, archived, mastered, retention }) {
    const count = n => Number.isSafeInteger(n) && n >= 0;
    const { bands, days } = retention ?? {};
    return count(total) && count(archived) && count(mastered) &&
      Array.isArray(bands) && bands.length === 5 && bands.every(count) &&
      bands.reduce((sum, n) => sum + n, archived) === total && bands[4] === mastered &&
      validReviewDays(days, 30, 'due') && midnight(Date.parse(days[0].date)) === midnight() &&
      days.every(day => count(day.risk) && day.risk <= day.due) &&
      days.reduce((sum, day) => sum + day.due, 0) <= total - archived - mastered;
  }

  function render() {
    panel.hidden = !snapshot;
    bands.replaceChildren();
    list.replaceChildren();
    if (!snapshot) return;
    const { total, archived, retention } = snapshot;
    const empty = total === 0 || total === archived;
    const ready = !empty && valid(snapshot);
    $('#risk-window').hidden = $('#risk-note').hidden = bands.hidden = list.hidden = !ready;
    const status = $('#retention-status');
    if (!ready) {
      status.textContent = msg(empty ? 'retentionEmpty' : 'retentionUnavailable');
      return;
    }
    for (const n of windows) {
      const button = $('#risk-' + n);
      button.classList.toggle('on', length === n);
      button.setAttribute('aria-pressed', String(length === n));
    }
    const labels = [msg('bandZero'), msg('bandEarly'), msg('bandMiddle'), msg('bandLate'), msg('mastered')];
    retention.bands.forEach((count, i) => {
      const row = elem('li'), track = elem('span', 'forecast-track'), bar = elem('span');
      track.setAttribute('aria-hidden', 'true');
      bar.style.width = (count / (total - archived) * 100) + '%';
      track.append(bar);
      row.append(elem('span', '', labels[i]), elem('b', '', String(count)), track);
      bands.append(row);
    });
    const days = retention.days.slice(0, length);
    const sum = key => days.reduce((n, day) => n + day[key], 0);
    status.textContent = msg('riskSummary', { days: length, risk: sum('risk'), due: sum('due') });
    renderStatsDays(list, days, days.map(day => day.risk));
  }

  for (const n of windows) $('#risk-' + n).onclick = () => {
    length = n;
    render();
  };
  return {
    load(data) {
      snapshot = data;
      render();
    },
    relabel: render,
  };
};
