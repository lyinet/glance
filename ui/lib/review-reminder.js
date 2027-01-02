'use strict';

// The native scheduler owns the clock, delivery status and settings. Preview
// requests use the same decision as delivery without reserving a reminder.
window.GlanceReviewReminder = function ({ $, msg, invoke, listen, queue, rows, onSaving }) {
  const get = name => $('#reminder-' + name);
  const toggle = $('#planner-reminder'), panel = get('panel'), status = get('status');
  const enabled = get('enabled'), time = get('time'), threshold = get('threshold');
  const quiet = get('quiet'), from = get('from'), until = get('until');
  const inputs = [enabled, time, threshold, quiet, from, until];
  const states = {
    off: () => msg('reminderOff'), waiting: () => msg('reminderWaiting'),
    quiet: () => msg('reminderSilent'), tomorrow: () => msg('reminderTomorrow'),
    below: () => msg('reminderBelow'), ready: () => msg('reminderReady'), sent: () => msg('reminderSent'),
  };
  let confirmed = null, preview = null, forecast = null;
  let reading = false, writing = false, locked = false, saved = false, failure = '';
  let serial = 0, timer, alertTimer, notice = null;
  const minute = value => Number.isInteger(value) && value >= 0 && value < 1440;
  const format = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  const parse = input => /^([01]\d|2[0-3]):[0-5]\d$/.test(input.value)
    ? Number(input.value.slice(0, 2)) * 60 + Number(input.value.slice(3)) : null;
  const positive = n => Number.isInteger(n) && n >= 1 && n <= 9999;
  const same = (a, b) => a && b && a.enabled === b.enabled && a.minute === b.minute &&
    a.threshold === b.threshold && a.quiet === b.quiet && a.quiet_start === b.quiet_start && a.quiet_end === b.quiet_end;
  const validLoad = data => Number.isSafeInteger(data?.due) && data.due >= 0 &&
    Number.isInteger(data.goal) && data.goal >= 5 && data.goal <= 100;

  function valid(data, expected) {
    const plan = data?.plan;
    if (!validLoad(data) || !plan || typeof plan.enabled !== 'boolean' || typeof plan.quiet !== 'boolean' ||
        ![plan.minute, plan.quiet_start, plan.quiet_end, data.effective_minute].every(minute) ||
        !positive(plan.threshold) || (plan.quiet && plan.quiet_start === plan.quiet_end) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(data.local_date) || !Object.hasOwn(states, data.status) ||
        (data.status === 'off') !== !plan.enabled || (expected && !same(plan, expected))) return false;
    if (data.status === 'ready' && data.due < plan.threshold) return false;
    return data.status !== 'below' || data.due < plan.threshold;
  }

  function fill(plan) {
    enabled.checked = plan.enabled;
    time.value = format(plan.minute);
    threshold.value = String(plan.threshold);
    quiet.checked = plan.quiet;
    from.value = format(plan.quiet_start);
    until.value = format(plan.quiet_end);
  }

  function draft() {
    const count = /^[1-9]\d{0,3}$/.test(threshold.value) ? Number(threshold.value) : null;
    const start = parse(from), end = parse(until);
    const validHours = minute(start) && minute(end) && start !== end;
    const invalid = [false, !minute(parse(time)), !positive(count), false,
      quiet.checked && !validHours, quiet.checked && !validHours];
    inputs.forEach((input, i) => input.setAttribute('aria-invalid', String(invalid[i])));
    if (invalid.some(Boolean)) return null;
    return { enabled: enabled.checked, minute: parse(time), threshold: count, quiet: quiet.checked,
      quiet_start: start ?? confirmed.quiet_start, quiet_end: end ?? confirmed.quiet_end };
  }

  function markDays() {
    const limit = panel.hidden ? null : preview?.plan.threshold;
    let days = 0;
    for (let i = 0; i < rows.children.length; i++) {
      const hit = !!limit && forecast?.days[i]?.due >= limit;
      rows.children[i].classList.toggle('reminder-match', hit);
      if (hit) days++;
    }
    if (limit) get('load').textContent = forecast
      ? msg('reminderLoad', { days, threshold: limit }) : msg('reminderNoLoad');
  }

  function render() {
    toggle.disabled = writing || locked;
    if (panel.hidden) return;
    const busy = writing || locked;
    get('fields').hidden = !confirmed;
    for (const input of inputs) input.disabled = busy || !confirmed;
    get('hours').hidden = !quiet.checked;
    from.disabled = until.disabled = busy || !confirmed || !quiet.checked;
    get('refresh').disabled = busy || reading;
    get('cancel').disabled = busy;
    const dirty = preview && !same(confirmed, preview.plan);
    get('save').disabled = busy || reading || !dirty;
    get('preview').hidden = !preview;
    if (preview) {
      get('message').textContent = msg('reminderTitle') + '\n' + msg('reminderBody', preview);
      get('check').textContent = msg('reminderCheck', {
        date: preview.local_date, time: format(preview.effective_minute), state: states[preview.status](),
      });
    }
    markDays();
    status.classList.toggle('error', !!failure);
    status.textContent = failure ? msg(failure) : writing ? msg('reminderSaving') : reading ? msg('reminderLoading')
      : dirty ? msg('reminderDraft') : saved ? msg('reminderSaved') : '';
  }

  function schedule() {
    clearTimeout(timer);
    if (!panel.hidden && !failure && !writing && !reading && !locked) {
      timer = setTimeout(refresh, 60000 - Date.now() % 60000);
    }
  }

  async function read(expected, focus = false) {
    const ticket = ++serial;
    clearTimeout(timer);
    reading = true;
    failure = '';
    render();
    try {
      const result = await invoke('review_reminder', { draft: expected });
      if (serial !== ticket) return;
      if (!valid(result, expected)) throw 'reminderLoadFailed';
      if (!expected) {
        confirmed = result.plan;
        fill(confirmed);
      }
      preview = result;
    } catch (err) {
      if (serial !== ticket) return;
      failure = err === 'reminderClockError' ? err : 'reminderLoadFailed';
      preview = null;
    }
    reading = false;
    render();
    if (focus && !locked) (confirmed ? enabled : get('refresh')).focus();
    schedule();
  }

  function refresh() {
    if (panel.hidden || writing || locked) return;
    if (!confirmed) return read(null, true);
    const plan = draft();
    if (!plan) {
      ++serial;
      clearTimeout(timer);
      reading = false;
      preview = null;
      failure = 'reminderInvalid';
      return render();
    }
    return read(same(plan, confirmed) ? null : plan);
  }

  async function save() {
    if (panel.hidden || writing || reading || locked || !preview) return;
    const plan = draft();
    if (!same(plan, preview.plan)) return edit();
    if (same(plan, confirmed)) return;
    const ticket = ++serial;
    clearTimeout(timer);
    writing = true;
    failure = '';
    onSaving();
    render();
    try {
      const result = await invoke('save_review_reminder', { plan });
      if (ticket !== serial) return;
      if (!valid(result, plan)) throw 'reminderSaveFailed';
      preview = result;
      confirmed = result.plan;
      fill(confirmed);
      saved = true;
      if (!confirmed.enabled) dismiss();
    } catch (err) {
      if (ticket !== serial) return;
      failure = err === 'reminderClockError' ? err : 'reminderSaveFailed';
    }
    writing = false;
    onSaving();
    render();
    schedule();
  }

  function edit() {
    if (!confirmed || writing || locked || panel.hidden) return;
    saved = false;
    preview = null;
    return refresh();
  }

  function close() {
    ++serial;
    clearTimeout(timer);
    reading = writing = saved = false;
    confirmed = preview = null;
    failure = '';
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    markDays();
  }

  function dismiss() {
    clearTimeout(alertTimer);
    notice = null;
    get('alert').hidden = true;
  }

  function relabelAlert() {
    if (notice) get('body').textContent = msg('reminderBody', notice);
  }

  listen('review-reminder', ({ payload }) => {
    if (!validLoad(payload) || !payload.due) return;
    dismiss();
    notice = payload;
    relabelAlert();
    get('alert').hidden = false;
    alertTimer = setTimeout(dismiss, 60000);
    return refresh();
  });
  get('dismiss').onclick = dismiss;
  get('queue').onclick = () => {
    if (!notice) return;
    dismiss();
    return queue();
  };
  toggle.onclick = () => {
    if (locked || writing) return;
    if (!panel.hidden) return close();
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    return read(null, true);
  };
  get('cancel').onclick = () => {
    if (locked || writing) return;
    close();
    toggle.focus();
  };
  for (const input of inputs) input.oninput = edit;
  get('save').onclick = save;
  get('refresh').onclick = refresh;
  window.addEventListener('focus', () => {
    if (!reading && !failure) return refresh();
  });
  return {
    close, relabelAlert, writing: () => writing,
    sync(data, blocked) {
      const changed = data && forecast?.current_goal !== data.current_goal;
      const resumed = locked && !blocked;
      forecast = data;
      locked = blocked;
      render();
      // A pending preview may already contain the previous goal. Refresh
      // with the current draft so read() retires that request's ticket.
      if ((changed || (resumed && !reading)) && !panel.hidden && !failure && !writing && !locked) refresh();
    },
  };
};
