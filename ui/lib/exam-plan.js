'use strict';

window.GlanceExamPlan = function ({ mistakes, $, elem, msg, invoke, show, back, queue, midnight, validReviewDays, onRating }) {
  const get = id => $('#exam-' + id);
  const input = get('date'), target = get('target');
  const validTarget = () => /^[1-9]\d{0,6}$/.test(target.value) && Number(target.value) <= 1000000;
  const DAY = 86400000;
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  const validDate = date => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && iso(Date.parse(date)) === date;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  let active = false, revision = 0, timer, data, undo, pending, returning, revealed, confirmClear, dirty, status;

  function valid(plan) {
    if (plan === null) return true;
    if (!validDate(plan?.date) || plan.today !== iso(Date.now()) ||
        !count(plan.total) || !plan.total || plan.total > 1000000 || !count(plan.completed) ||
        !count(plan.shortfall) || plan.completed + plan.shortfall > plan.total ||
        !Number.isSafeInteger(plan.adjustment) || Math.abs(plan.adjustment) > plan.total) return false;
    const length = Math.max(0, 1 + (Date.parse(plan.date) - Date.parse(plan.today)) / DAY);
    if (length > 366 || !validReviewDays(plan.days, length, 'new_words')) return false;
    if (!length) return plan.card === null;
    if (plan.days[0].date !== plan.today || plan.days.some(d => !count(d.review) || !count(d.scheduled) ||
        !count(d.repeats) || d.repeats > d.scheduled || d.scheduled > d.review)) return false;
    const fixed = plan.days.reduce((sum, d) => sum + d.scheduled - d.repeats, 0);
    const flexible = plan.days.reduce((sum, d) => sum + d.new_words + d.review - d.scheduled, 0);
    if (flexible !== Math.max(0, plan.total - plan.completed - fixed) || plan.shortfall > flexible) return false;
    if (plan.card === null) return true;
    const marker = plan.card?.marker;
    return plan.days[0].new_words + plan.days[0].review > 0 && typeof marker?.word === 'string' &&
      !!marker.word && count(marker.added) && count(marker.due) && count(marker.reviews) &&
      typeof plan.card.meaning === 'string';
  }

  function dates() {
    const today = midnight() - DAY;
    input.min = iso(today);
    input.max = iso(today + 365 * DAY);
  }

  function validInput() {
    return validDate(input.value) && input.value >= input.min && input.value <= input.max;
  }

  function calendar() {
    const rows = get('days');
    rows.replaceChildren();
    for (const day of data?.days || []) {
      const row = elem('tr');
      const label = elem('th', '', day.date);
      label.scope = 'row';
      if (day.date === data.today) row.setAttribute('aria-current', 'date');
      row.append(label);
      for (const n of [day.new_words, day.review, day.scheduled, day.new_words + day.review]) row.append(elem('td', '', String(n)));
      rows.append(row);
    }
  }

  function render() {
    if (!active) return;
    const busy = !!pending || returning;
    for (const key of ['save', 'clear', 'refresh', 'queue', 'show', 'again', 'good', 'undo']) get(key).disabled = busy;
    input.disabled = target.disabled = busy;
    get('back').disabled = returning || pending === 'write';
    get('clear').hidden = !data;
    get('clear').textContent = confirmClear ? msg('examConfirm') : msg('examClear');
    get('status').textContent = status?.() || '';
    input.setAttribute('aria-invalid', String(dirty && !validInput()));
    target.setAttribute('aria-invalid', String(dirty && !validTarget()));
    get('data').hidden = !data;
    if (!data) return;
    const { date, total, completed, days, card } = data;
    get('countdown').textContent = !days.length ? msg('examExpired', { date }) :
      days.length === 1 ? msg('examToday', { date }) : msg('examDays', { date, days: days.length - 1 });
    get('progress').hidden = get('meter').hidden = !days.length;
    get('progress').textContent = msg('examProgress', { done: completed, total, left: total - completed });
    get('meter').max = total || 1;
    get('meter').value = completed;
    const today = days[0];
    const quota = today && msg('examQuota', { fresh: today.new_words, review: today.review });
    const notes = [];
    if (today) {
      if (completed === total) notes.push(msg('examFinished'));
      if (today.new_words || today.review) {
        notes.push(quota);
        if (today.repeats) notes.push(msg('examRepeat'));
        if (!card && !data.shortfall && today.new_words + today.review > today.repeats) notes.push(msg('examBlocked'));
      } else if (completed !== total) notes.push(msg('examCaughtUp'));
    }
    get('quota').textContent = notes.join(' ');
    const count = Math.abs(data.adjustment);
    get('adjustment').textContent = !today ? '' : data.adjustment > 0 ? msg('examAhead', { count }) :
      data.adjustment < 0 ? msg('examBehind', { count }) : msg('examOnTrack');
    get('shortfall').textContent = today && data.shortfall ? msg('examShortfall', { count: data.shortfall }) : '';
    get('calendar').hidden = !today;
    get('card').hidden = get('effect').hidden = !card;
    get('word').textContent = card?.marker.word || '';
    get('meaning').textContent = revealed ? card?.meaning || msg('examNoMeaning') : '';
    get('meaning').hidden = get('again').hidden = get('good').hidden = !revealed;
    get('show').hidden = revealed;
    get('undo').hidden = !undo;
  }

  function schedule() {
    clearTimeout(timer);
    if (active && !returning && !pending) {
      timer = setTimeout(() => refresh(), Math.max(1, midnight() - Date.now()));
    }
  }

  // Keep a draft date on a focus refresh. The saved plan and the card being
  // graded always use the date returned by the native command.
  let lastMistake;
  async function update(action, value) {
    if (!active || pending || returning) return;
    const id = ++revision;
    const read = action === 'read';
    clearTimeout(timer);
    pending = read ? 'read' : 'write';
    confirmClear = false;
    status = null;
    render();
    let reading = read;
    const goal = value === null ? 0 : Number(target.value);
    try {
      if (action === 'rate' || action === 'undo') {
        const { date, today, card } = data;
        const receipt = action === 'rate'
          ? await invoke('grade_exam', { date, today, target: data.total, marker: card.marker, remembered: value })
          : await invoke('echo_undo_grade', undo);
        onRating();
        if (id !== revision) return;
        if (!count(receipt?.today_reviewed) || (action === 'rate' &&
            (typeof receipt.undo_id !== 'string' || !receipt.undo_id))) throw new Error();
        if (action === 'rate') lastMistake = mistakes.answer(card.marker.word, value);
        else mistakes.undo(lastMistake);
        undo = action === 'rate' ? { word: card.marker.word, undoId: receipt.undo_id } : null;
        reading = true;
      }
      const plan = action === 'save' ? await invoke('set_exam_date', { date: value, target: goal }) : await invoke('exam_plan');
      if (id !== revision) return;
      if (!valid(plan) || (action === 'save' && ((plan?.date ?? null) !== value || (plan?.total ?? 0) !== goal))) throw new Error();
      if (action === 'save') {
        dirty = false;
        status = value ? () => msg('examSaved') : () => msg('examCleared');
      }
      if (!plan || plan.date !== data?.date || plan.today !== data?.today) undo = null;
      revealed = read && revealed && !!plan?.card && JSON.stringify(plan.card) === JSON.stringify(data?.card);
      data = plan;
      if (!dirty) {
        input.value = data?.date || '';
        target.value = data ? String(data.total) : '';
      }
    } catch (error) {
      if (id !== revision) return;
      if (error === 'examInvalid') status = () => msg('examInvalid');
      else {
        data = null;
        revealed = false;
        if (reading) status = () => msg('examLoadFailed');
        else if (action === 'save') status = () => msg('examSaveFailed');
        else if (error === 'examChanged' || error === 'reviewUndoStale') status = () => msg('examChanged');
        else status = () => msg('examGradeFailed');
      }
    }
    pending = null;
    dates();
    calendar();
    render();
    schedule();
    if (!read) (data?.card ? get('show') : get('status')).focus();
  }

  const refresh = () => update('read');
  $('#lex-exam').onclick = async () => {
    active = true;
    dirty = revealed = returning = confirmClear = false;
    data = undo = pending = status = null;
    input.value = target.value = '';
    dates();
    show();
    await refresh();
    if (active && !returning) input.focus();
  };
  input.oninput = target.oninput = () => {
    dirty = true;
    confirmClear = false;
    status = null;
    render();
  };
  get('save').onclick = () => {
    dates();
    if (!validInput()) {
      dirty = true;
      status = () => msg('examInvalid');
      render();
      return input.focus();
    }
    if (!validTarget()) {
      dirty = true;
      status = () => msg('examTargetInvalid');
      render();
      return target.focus();
    }
    return update('save', input.value);
  };
  get('clear').onclick = () => {
    if (confirmClear) return update('save', null);
    confirmClear = true;
    render();
  };
  get('show').onclick = () => {
    if (pending || returning || !data?.card) return;
    revealed = true;
    render();
    get('good').focus();
  };
  for (const name of ['again', 'good']) get(name).onclick = () => {
    if (data?.card && revealed) return update('rate', name === 'good');
  };
  get('undo').onclick = () => { if (undo && data) return update('undo'); };
  get('queue').onclick = () => queue();
  get('back').onclick = () => back();
  get('refresh').onclick = refresh;
  window.addEventListener('focus', refresh);
  return {
    relabel: render,
    leave() { active = false; ++revision; clearTimeout(timer); },
    beginReturn() {
      if (returning || pending === 'write') return false;
      ++revision;
      pending = null;
      returning = true;
      clearTimeout(timer);
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      status = () => msg('sentenceReturnFailed');
      render();
      schedule();
      get('back').focus();
    },
  };
};
