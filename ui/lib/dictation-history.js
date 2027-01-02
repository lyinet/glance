'use strict';

window.GlanceDictationHistory = function ({ $, msg, elem, queueTime, formatReviewDuration, invoke, openQueue, openTraining, refresh }) {
  const button = $('#stats-dictation'), panel = $('#dictation-history');
  const scores = $('#dictation-scores'), words = $('#dictation-words');
  const addAll = $('#dictation-add-all'), go = $('#dictation-open-repeat');
  const train = $('#dictation-training'), trainingCount = $('#dictation-training-count');
  let open = false, report = null, pending = false, stale = false, notice = null;

  const size = c => c.correct + c.wrong + c.skipped;
  const rate = c => Math.round(c.correct * 100 / size(c)) + '%';
  function countsValid(c, max) {
    return c && [c.correct, c.wrong, c.skipped].every(n => Number.isSafeInteger(n) && n >= 0)
      && size(c) > 0 && size(c) <= max;
  }
  function valid({ scores, weak, positions = [], trend }) {
    if (!Array.isArray(scores) || !Array.isArray(weak) || scores.length > 50 ||
        !scores.every(s => Number.isSafeInteger(s?.ts) && s.ts >= 0 && queueTime(s.ts) && countsValid(s.counts, 30)
          && (s.words == null || s.words === size(s.counts))
          && (s.duration_ms == null || (Number.isSafeInteger(s.duration_ms) && s.duration_ms >= 0))) ||
        !Array.isArray(positions) || !positions.every(p => Number.isSafeInteger(p?.position) && p.position > 0
          && Number.isSafeInteger(p.count) && p.count > 0) ||
        (trend && (!Number.isInteger(trend.rounds) || trend.rounds < 1 || trend.rounds * 2 > scores.length ||
          ![trend.recent, trend.previous].every(n => Number.isInteger(n) && n >= 0 && n <= 100))) ||
        weak.length > 10 ||
        !weak.every(w => typeof w?.word === 'string' && w.word.trim() && countsValid(w.counts, scores.length)
          && w.counts.wrong + w.counts.skipped > 0)) return false;
    const sum = (list, key) => list.reduce((n, item) => n + item.counts[key], 0);
    return ['wrong', 'skipped'].every(key => sum(scores, key) >= sum(weak, key))
      && !!weak.length === !!(sum(scores, 'wrong') + sum(scores, 'skipped'));
  }
  function row(label, counts, score) {
    const tr = elem('tr');
    const heading = elem('th', '', label);
    heading.setAttribute('scope', 'row');
    tr.append(heading);
    if (score) tr.append(elem('td', '', String(size(counts))));
    for (const value of [counts.correct, counts.wrong, counts.skipped, rate(counts)]) {
      tr.append(elem('td', '', String(value)));
    }
    if (score) tr.append(elem('td', '', score.duration_ms == null ? '—' : formatReviewDuration(score.duration_ms)));
    return tr;
  }

  const candidates = () => report.weak.flatMap(w => w.candidate ? [w.candidate] : []);
  async function enqueue(selected) {
    if (pending || stale || !selected.length || !report?.latest) return;
    const source = report;
    pending = true;
    notice = null;
    render();
    try {
      const fresh = await invoke('queue_dictation_words', { latest: source.latest, words: selected });
      if (source !== report) return refresh();
      if (!fresh || !valid(fresh)) {
        stale = true;
        notice = () => msg('dictationQueueChanged');
      } else {
        report = fresh;
        notice = () => msg('dictationQueued', { count: selected.length });
      }
    } catch (err) {
      if (source !== report) return;
      stale = err === 'dictationQueueChanged';
      notice = () => msg(stale ? 'dictationQueueChanged' : 'dictationQueueFailed');
    } finally {
      pending = false;
      render();
    }
  }
  function renderTraining(ok) {
    const summary = report?.training;
    const misses = ok ? report.scores.reduce((n, s) => n + s.counts.wrong + s.counts.skipped, 0) : 0;
    const valid = ok && Number.isSafeInteger(summary?.total) && summary.total >= 0
      && summary.total <= misses && Number.isSafeInteger(summary.high_risk)
      && summary.high_risk >= 0 && summary.high_risk <= summary.total;
    train.disabled = pending || stale || !valid || !summary.total;
    trainingCount.textContent = !ok || stale ? msg('trainingUnavailable')
      : !report.scores.length || !report.weak.length ? msg('trainingEmpty')
      : !valid ? msg('trainingUnavailable') : !summary.total ? msg('trainingEmpty')
      : msg('trainingCount', { total: summary.total, risk: summary.high_risk });
  }
  function render() {
    panel.hidden = !open || button.disabled;
    train.disabled = true;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    scores.replaceChildren();
    words.replaceChildren();
    if (panel.hidden) return;
    const status = $('#dictation-status');
    const ok = report != null && valid(report);
    renderTraining(ok);
    $('#dictation-results').hidden = !ok || !report.scores.length;
    if (!ok || !report.scores.length) {
      status.textContent = msg(ok ? 'dictationHistoryEmpty' : 'dictationHistoryUnavailable');
      return;
    }
    const total = { correct: 0, wrong: 0, skipped: 0 };
    for (const score of report.scores) {
      const { ts, counts } = score;
      for (const key of Object.keys(total)) total[key] += counts[key];
      scores.append(row(queueTime(ts), counts, score));
    }
    status.textContent = msg('dictationTotals', { rounds: report.scores.length, questions: size(total), rate: rate(total) });
    const { trend, positions } = report;
    $('#dictation-trend').textContent = trend ? msg('dictationTrend', {
      rounds: trend.rounds, recent: trend.recent, previous: trend.previous,
    }) : msg('dictationTrendEmpty');
    $('#dictation-positions').textContent = positions?.length
      ? positions.map(p => msg('dictationPosition', { position: p.position, count: p.count })).join(' · ')
      : msg('dictationPositionEmpty');
    $('#dictation-weak').hidden = !report.weak.length;
    $('#dictation-weak-note').textContent = msg(report.weak.length ? 'dictationWeakNote' : 'dictationWeakEmpty');
    addAll.disabled = pending || stale || !report.latest || !candidates().length;
    go.disabled = pending;
    $('#dictation-action-status').textContent = pending ? msg('dictationQueuing') : notice?.() ?? '';
    $('#dictation-action-status').classList.toggle('error', stale);
    for (const { word, counts, queued, candidate } of report.weak) {
      const tr = row(word, counts), cell = elem('td');
      if (candidate && report.latest) {
        const add = elem('button', 'ghost', msg('dictationAdd'));
        add.setAttribute('aria-label', msg('dictationAddWord', { word }));
        add.disabled = pending || stale;
        add.onclick = () => enqueue([candidate]);
        cell.append(add);
      } else {
        cell.textContent = msg(queued ? 'dictationInQueue' : 'dictationInactive');
      }
      tr.append(cell);
      words.append(tr);
    }
  }
  addAll.onclick = () => enqueue(candidates());
  go.onclick = () => !pending && openQueue();
  train.onclick = () => !panel.hidden && !train.disabled && openTraining();
  button.onclick = () => {
    if (button.disabled) return;
    open = !open;
    render();
  };
  return {
    load(stats) {
      button.disabled = !stats;
      report = stats?.dictation;
      stale = false;
      notice = null;
      render();
    },
    relabel: render,
  };
};
