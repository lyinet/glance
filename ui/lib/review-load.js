'use strict';

// Both views draw the same native UTC buckets. Only Stats requests tag advice.
window.GlanceReviewLoad = function ({ $, msg, elem, midnight, validReviewDays }) {
  const apply = $('#load-apply');
  let home, stats;

  function validLimits(limits, goal) {
    return Number.isSafeInteger(limits?.new_limit) && limits.new_limit >= 0 &&
      Number.isSafeInteger(limits.review_limit) && limits.review_limit > 0 &&
      limits.new_limit + limits.review_limit === goal;
  }

  function read(data) {
    const { total, daily_goal: goal, forecast, workload } = data ?? {};
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(goal) || goal < 5 || goal > 100 ||
        !validReviewDays(forecast, 14, 'due') || midnight(Date.parse(forecast[0].date)) !== midnight() ||
        !Array.isArray(workload?.overloaded)) return null;
    const sum = forecast.reduce((n, day) => n + day.due, 0);
    if (sum > total || (sum ? !validLimits(workload.suggested, goal) : workload.suggested !== null)) return null;
    const over = workload.overloaded;
    if (over.length > 14 || over.some((i, k) => !Number.isInteger(i) || i < 0 || i > 13 || i <= over[k - 1]) ||
        forecast.some((day, i) => over.includes(i) !== (day.due > goal))) return null;
    return { total, goal, forecast, sum, over, suggested: workload.suggested, tags: workload.by_tag };
  }

  function draw(view, data) {
    const node = part => $('#' + view + '-load-' + part);
    const summary = node('summary'), days = node('days'), plot = node('plot');
    $('#' + view + '-load').hidden = false;
    plot.hidden = node('advice').hidden = true;
    days.replaceChildren();
    node('range').textContent = node('advice').textContent = '';
    summary.classList.toggle('warning', !data || !!data.over.length);
    if (!data?.sum) {
      summary.textContent = !data ? msg('loadUnavailable') : msg(data.total ? 'loadEmpty' : 'loadNoWords');
      return;
    }
    const { goal, forecast, over, suggested } = data;
    const peak = forecast.reduce((a, b) => a.due >= b.due ? a : b);
    const scale = Math.max(goal, peak.due);
    const y = count => 92 - 84 * count / scale;
    node('range').textContent = forecast[0].date.slice(5) + ' – ' + forecast[13].date.slice(5);
    const line = node('goal');
    line.setAttribute('y1', y(goal));
    line.setAttribute('y2', y(goal));
    node('curve').setAttribute('points', forecast.map(({ due }, i) => (5 + i * 10) + ',' + y(due)).join(' '));
    days.replaceChildren(...forecast.map(({ date, due }, i) => {
      const row = elem('li');
      row.classList.toggle('over', over.includes(i));
      const label = msg(over.includes(i) ? 'loadDayOver' : 'loadDay', { date, due });
      row.title = label;
      row.setAttribute('aria-label', label);
      const day = elem('time', '', date.slice(-2));
      day.setAttribute('datetime', date);
      const marker = elem('span', 'load-marker');
      marker.style.top = y(due) + '%';
      row.append(elem('b', '', String(due)), marker, day);
      return row;
    }));
    plot.style.setProperty('--load-digits', Math.max(2, String(peak.due).length));
    plot.hidden = false;
    summary.textContent = msg(over.length ? 'loadOver' : 'loadWithin',
      { count: over.length, goal, date: peak.date, peak: peak.due });
    node('advice').textContent = msg('loadAdvice', suggested);
    node('advice').hidden = false;
  }

  function suggestion(tag) {
    if (!stats?.sum || !stats.tags || !Object.hasOwn(stats.tags, tag)) return null;
    const limits = stats.tags[tag];
    return validLimits(limits, stats.goal) ? { limits, date: stats.forecast[0].date } : null;
  }

  function renderTag(tag, current, writing, missing) {
    const advice = suggestion(tag);
    const same = advice && current && advice.limits.new_limit === current.new_limit &&
      advice.limits.review_limit === current.review_limit;
    $('#load-tag').hidden = missing || !stats;
    $('#load-tag-advice').textContent = advice
      ? msg(same ? 'loadAlreadyApplied' : 'loadTagAdvice', { tag, ...advice.limits }) : msg('loadTagEmpty');
    apply.hidden = !advice || !!same;
    apply.disabled = writing || missing || apply.hidden || !stats;
  }

  return {
    home(data) {
      home = read(data);
      draw('home', home);
      return !!home;
    },
    stats(data) {
      stats = read(data);
      draw('stats', stats);
      $('#load-note').hidden = !stats?.sum;
    },
    relabel() {
      if (home !== undefined) draw('home', home);
      if (stats !== undefined) draw('stats', stats);
    },
    renderTag, suggestion,
  };
};
