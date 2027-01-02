'use strict';

window.GlanceReviewPlanner = function ({ $, elem, msg, invoke, listen, queue, show, back, validReviewDays, midnight, locale, onGoal }) {
  const get = name => $('#planner-' + name);
  const exit = get('back'), input = get('minutes'), preview = get('preview'), apply = get('apply');
  const status = get('status'), rows = get('days');
  let data = null, request = 0, timer, failure = '';
  let reading = false, saving = false, returning = false, saved = false, dirty = false;
  const reminders = window.GlanceReviewReminder({
    $, msg, invoke, listen, queue, rows, onSaving: () => { render(); schedule(); },
  });
  const busy = () => reading || saving || returning || reminders.writing();
  const minutes = () => /^[1-9]\d{0,3}$/.test(input.value) && Number(input.value) <= 1440 ? Number(input.value) : null;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const goal = n => count(n) && n >= 5 && n <= 100;
  const current = plan => midnight(Date.parse(plan.days[0].date)) === midnight();
  const actionable = () => data && data.suggested_goal !== null && data.current_goal !== data.suggested_goal;

  // Only display a complete, consistent native preview for this budget.
  function valid(plan, budget) {
    if (plan?.minutes !== budget || !goal(plan.current_goal) ||
        !count(plan.today_reviewed) || !count(plan.overdue) ||
        !count(plan.seconds_per_review) || !plan.seconds_per_review ||
        plan.capacity !== Math.floor(budget * 60 / plan.seconds_per_review) ||
        !validReviewDays(plan.days, 14, 'due') || !current(plan) || plan.overdue > plan.days[0].due) return false;
    const suggested = plan.suggested_goal;
    if (plan.days.some(d => d.due) ? !goal(suggested) || suggested > plan.capacity : suggested !== null) return false;
    let before = 0, after = 0;
    return plan.days.every((day, i) => {
      const done = i === 0 ? plan.today_reviewed : 0;
      const carry = (left, limit) => Math.max(0, left + day.due - Math.max(0, limit - done));
      before = carry(before, plan.current_goal);
      after = carry(after, suggested ?? plan.current_goal);
      return count(day.high_risk) && day.high_risk <= day.due &&
        count(day.current_backlog) && day.current_backlog === before &&
        count(day.suggested_backlog) && day.suggested_backlog === after;
    });
  }

  function drawDays() {
    const format = new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', month: 'short', day: 'numeric' });
    const peak = Math.max(1, ...data.days.map(day => day.due));
    const backlog = n => elem('td', n ? 'carry' : '', String(n));
    rows.replaceChildren(...data.days.map((day, i) => {
      const row = elem('tr');
      const over = day.due > data.current_goal;
      const heat = !day.due ? 0 : day.due * 2 < data.current_goal ? 1 : day.due < data.current_goal ? 2 : 3;
      row.classList.add('heat-' + heat);
      row.classList.toggle('over', over);
      if (!i) row.setAttribute('aria-current', 'date');
      const date = elem('th'), time = elem('time', '', format.format(Date.parse(day.date)));
      date.setAttribute('scope', 'row');
      time.setAttribute('datetime', day.date);
      time.title = day.date;
      date.append(time);
      const cell = elem('td'), load = elem('div', 'planner-load');
      const track = elem('span', 'forecast-track'), bar = elem('span');
      track.setAttribute('aria-hidden', 'true');
      bar.style.width = day.due / peak * 100 + '%';
      track.append(bar);
      load.append(track, elem('b', '', String(day.due)));
      cell.append(load);
      row.append(date, cell, elem('td', '', String(day.high_risk)),
        backlog(day.current_backlog), backlog(day.suggested_backlog));
      return row;
    }));
  }

  function risk(id, field) {
    const days = data.days.filter(d => d[field] > 0).length;
    const node = get(id);
    node.classList.toggle('warning', days > 0);
    node.textContent = days ? msg('plannerCarry', { days, left: data.days[13][field] }) : msg('plannerClear');
  }

  function render() {
    exit.disabled = input.disabled = saving || returning || reminders.writing();
    input.setAttribute('aria-invalid', String(failure === 'plannerInvalid'));
    preview.disabled = busy();
    status.classList.toggle('error', !!failure);
    status.textContent = failure ? msg(failure) : reading ? msg('plannerLoading') : saving ? msg('plannerSaving')
      : saved ? msg('plannerSaved', { goal: data.current_goal }) : dirty ? msg('plannerDraft') : '';
    get('data').hidden = !data;
    apply.hidden = !actionable();
    apply.disabled = busy() || apply.hidden;
    get('range').textContent = data ? data.days[0].date + ' – ' + data.days[13].date : '';
    if (!data) {
      rows.replaceChildren();
      reminders.sync(null, saving || returning);
      return;
    }
    const { current_goal: goal, suggested_goal: suggestion, days, overdue, today_reviewed: done } = data;
    get('current').textContent = String(goal);
    get('suggested').textContent = suggestion === null ? '—' : String(suggestion);
    risk('current-risk', 'current_backlog');
    risk('suggested-risk', 'suggested_backlog');
    get('estimate').textContent = msg('plannerEstimate', {
      seconds: data.seconds_per_review, minutes: data.minutes, capacity: data.capacity,
    });
    get('reason').textContent = suggestion === null ? msg('loadEmpty') :
      suggestion === goal ? msg('plannerAlready') : msg('plannerReason');
    apply.textContent = suggestion === null ? '' : msg('plannerApply', { goal: suggestion });
    get('effect').hidden = !actionable();
    const total = days.reduce((n, day) => n + day.due, 0);
    get('totals').textContent = msg('plannerTotals', { total, overdue, done });
    drawDays();
    reminders.sync(data, saving || returning);
  }

  function leave() {
    reminders.close();
    ++request;
    clearTimeout(timer);
    data = null;
    failure = '';
    reading = saving = returning = saved = dirty = false;
    render();
  }

  function checkDay() {
    if (data && !busy() && !current(data)) return load(false);
  }

  function schedule() {
    clearTimeout(timer);
    if (!data || busy()) return;
    if (!current(data)) return checkDay();
    timer = setTimeout(checkDay, Math.max(1, midnight() - Date.now()));
  }

  async function load(focus = true) {
    if (busy()) return;
    const id = ++request, budget = minutes();
    clearTimeout(timer);
    data = null;
    saved = dirty = false;
    failure = budget ? '' : 'plannerInvalid';
    reading = !!budget;
    render();
    if (!budget) return input.focus();
    try {
      const dayEnd = midnight();
      const read = () => invoke('review_goal_forecast', { minutes: budget });
      let plan = await read();
      if (id !== request) return;
      // The midnight timer is paused during loading. If the response still
      // describes the day we left, fetch once more before enabling Apply.
      if (!returning && dayEnd !== midnight() && midnight(Date.parse(plan?.days?.[0]?.date)) === dayEnd) {
        plan = await read();
        if (id !== request) return;
      }
      if (!valid(plan, budget)) throw new Error();
      data = plan;
    } catch (err) {
      if (id !== request) return;
      failure = err === 'plannerInvalid' ? err : 'plannerLoadFailed';
    }
    reading = false;
    render();
    if (!returning && focus) (data ? input : preview).focus();
    return schedule();
  }

  async function save() {
    if (busy() || !actionable()) return;
    if (data.minutes !== minutes() || !current(data)) return load();
    const id = ++request, expected = data.suggested_goal;
    clearTimeout(timer);
    saving = true;
    saved = false;
    failure = '';
    render();
    try {
      const stats = await invoke('apply_review_goal', { preview: data });
      onGoal();
      if (id !== request) return;
      if (stats?.daily_goal !== expected) throw 'plannerUnconfirmed';
      // The native write verifies every bucket. With no change to due dates,
      // the proposed column is now also the current column.
      data = { ...data, current_goal: expected,
        days: data.days.map(d => ({ ...d, current_backlog: d.suggested_backlog })) };
      saved = true;
    } catch (err) {
      if (id !== request) return;
      failure = ['reviewGoalFailed', 'plannerChanged'].includes(err) ? err : 'plannerUnconfirmed';
      if (failure !== 'reviewGoalFailed') data = null;
    }
    saving = false;
    render();
    (saved ? status : data ? apply : preview).focus();
    return schedule();
  }

  $('#lex-planner').onclick = () => {
    show();
    if (!minutes()) input.value = '5';
    return load();
  };
  exit.onclick = () => back();
  preview.onclick = () => load();
  apply.onclick = save;
  input.oninput = () => {
    if (saving || returning || reminders.writing()) return;
    ++request;
    clearTimeout(timer);
    data = null;
    reading = saved = false;
    dirty = true;
    failure = '';
    render();
  };
  input.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    if (!event.repeat) return load();
  };
  window.addEventListener('focus', checkDay);
  return {
    leave, relabel: render, relabelReminder: reminders.relabelAlert,
    beginReturn() {
      if (saving || returning || reminders.writing()) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      if (!failure) failure = 'sentenceReturnFailed';
      render();
      exit.focus();
      schedule();
    },
  };
};
