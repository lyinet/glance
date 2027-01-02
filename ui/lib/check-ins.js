'use strict';

window.GlanceCheckIns = function ({ $, elem, msg, invoke, show, back, locale, onChange }) {
  const exit = $('#check-in-back'), refresh = $('#check-in-refresh'), status = $('#check-in-status');
  const previous = $('#check-in-prev'), next = $('#check-in-next'), latest = $('#check-in-latest');
  const grid = $('#check-in-days'), apply = $('#check-in-apply'), body = $('#check-in-data');
  const labels = {
    met: () => msg('checkInMet'), makeup: () => msg('checkInMadeUp'), missed: () => msg('checkInMissed'),
    open: () => msg('checkInOpen'), future: () => msg('checkInFuture'),
  };
  const utcDay = () => new Date(Date.now()).toISOString().slice(0, 10);
  const dayMs = 86400000;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const monthStart = month => Date.parse(month + '-01T00:00:00Z');
  function shift(month, delta) {
    const date = new Date(monthStart(month));
    date.setUTCMonth(date.getUTCMonth() + delta);
    return date.toISOString().slice(0, 7);
  }

  // Check calendar boundaries and totals before exposing any write action.
  function valid(data, month) {
    if (!data || !/^\d{4}-\d\d-\d\d$/.test(data.today) || !Number.isFinite(Date.parse(data.today)) ||
        new Date(data.today).toISOString().slice(0, 10) !== data.today) return false;
    const current = data.today.slice(0, 7);
    if (data.month !== (month ?? current) || data.month > current || !Array.isArray(data.days) ||
        ![data.current, data.best, data.limit, data.remaining].every(count) ||
        data.best < data.current || data.remaining > data.limit || (data.month !== current && data.remaining)) return false;
    const start = monthStart(data.month);
    if (data.days.length !== (monthStart(shift(data.month, 1)) - start) / dayMs) return false;
    const totals = { met: 0, makeup: 0, missed: 0 };
    for (const [i, d] of data.days.entries()) {
      if (d?.date !== new Date(start + i * dayMs).toISOString().slice(0, 10) ||
          !count(d.goal) || d.goal < 5 || d.goal > 100) return false;
      if (d.date > data.today) {
        if (d.status !== 'future' || d.reviewed !== null) return false;
      } else if (d.status === 'met') {
        if (d.reviewed !== null && (!count(d.reviewed) || d.reviewed < d.goal)) return false;
        totals.met++;
      } else {
        if (!count(d.reviewed) || d.reviewed >= d.goal) return false;
        if (d.date === data.today) {
          if (d.status !== 'open') return false;
        } else if (d.status === 'makeup' || d.status === 'missed') totals[d.status]++;
        else return false;
      }
    }
    return totals.met === data.met && totals.makeup === data.made_up && totals.missed === data.missed &&
      totals.makeup + data.remaining <= data.limit;
  }

  let data = null, selection = 0, request = 0, timer, observedDay;
  let reading = false, saving = false, returning = false, error = '', saved = '', stale = false;
  const busy = () => reading || saving || returning;
  const isCurrent = () => data.month === data.today.slice(0, 7);
  const eligible = () => data && !stale && isCurrent() && data.remaining > 0 &&
    data.days[selection].status === 'missed';

  function describe(day) {
    const date = day.date, label = labels[day.status]();
    return day.reviewed === null ? date + ' · ' + label :
      msg('checkInDay', { date, status: label, count: day.reviewed, goal: day.goal });
  }

  function renderSelection() {
    for (const [i, cell] of Array.from(grid.children).entries()) {
      cell.tabIndex = i === selection ? 0 : -1;
      cell.setAttribute('aria-pressed', String(i === selection));
    }
    const day = data.days[selection];
    $('#check-in-detail').textContent = describe(day);
    apply.hidden = !eligible();
    apply.disabled = busy() || apply.hidden;
    apply.textContent = msg('checkInApply', { date: day.date });
  }

  function select(i) {
    if (busy() || !data || !data.days[i] || data.days[i].status === 'future') return;
    selection = i;
    saved = '';
    if (!stale) error = status.textContent = '';
    renderSelection();
    grid.children[i].focus();
  }

  function render() {
    exit.disabled = saving || returning;
    refresh.disabled = busy();
    status.classList.toggle('error', !!error);
    status.textContent = error ? msg(error) : reading ? msg('checkInLoading') : saving ? msg('checkInSaving')
      : saved ? msg('checkInSaved', { date: saved }) : '';
    body.hidden = !data;
    if (!data) return;
    const start = monthStart(data.month);
    const format = options => new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...options });
    $('#check-in-month').textContent = format({ year: 'numeric', month: 'long' }).format(start);
    for (const [id, value] of Object.entries({ current: data.current, best: data.best, met: data.met,
      'made-up': data.made_up, missed: data.missed })) $('#check-in-' + id).textContent = String(value);
    previous.disabled = busy() || data.month === '1970-01';
    next.disabled = busy() || isCurrent();
    latest.hidden = isCurrent();
    latest.disabled = busy();
    $('#check-in-quota').textContent = isCurrent() ? msg('checkInQuota', data) : msg('checkInClosed');
    $('#check-in-rules').textContent = msg('checkInRules', { limit: data.limit });
    const weekday = format({ weekday: 'short' });
    const offset = (new Date(start).getUTCDay() + 6) % 7;
    $('#check-in-week').replaceChildren(...Array.from({ length: 7 }, (_, i) =>
      elem('span', '', weekday.format(start + (i - offset) * dayMs))));
    const last = isCurrent() ? Number(data.today.slice(-2)) - 1 : data.days.length - 1;
    grid.replaceChildren(...data.days.map((day, i) => {
      const cell = elem('button', 'check-in-day ' + day.status, String(i + 1));
      if (!i) cell.style.gridColumnStart = String(offset + 1);
      cell.setAttribute('aria-label', describe(day));
      if (day.date === data.today) cell.setAttribute('aria-current', 'date');
      cell.disabled = busy() || day.status === 'future';
      cell.onclick = () => select(i);
      cell.onkeydown = event => {
        const targets = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - 7, ArrowDown: i + 7, Home: 0, End: last };
        if (!Object.hasOwn(targets, event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        select(targets[event.key]);
      };
      return cell;
    }));
    renderSelection();
  }

  function leave() {
    ++request;
    clearTimeout(timer);
    data = observedDay = null;
    reading = saving = returning = stale = false;
    saved = error = status.textContent = '';
    grid.replaceChildren();
    body.hidden = true;
  }

  // A current-month page follows the server's UTC clock even if Refresh
  // beats the midnight timer. Only an explicit history page pins a month.
  function reloadMonth() {
    return load(data && !isCurrent() ? data.month : null);
  }

  function checkDay() {
    if (data && !busy() && observedDay !== utcDay()) return reloadMonth();
  }
  window.addEventListener('focus', checkDay);

  function schedule() {
    clearTimeout(timer);
    if (!data || returning) return;
    if (observedDay !== utcDay()) return reloadMonth();
    timer = setTimeout(checkDay, Math.max(1, Date.parse(observedDay) + dayMs - Date.now()));
  }

  async function load(month = null) {
    if (busy()) return;
    const id = ++request;
    clearTimeout(timer);
    observedDay = utcDay();
    data = null;
    reading = true;
    stale = false;
    error = saved = '';
    render();
    try {
      const page = await invoke('check_in_calendar', { month });
      if (id !== request) return;
      if (!valid(page, month)) throw new Error();
      data = page;
      selection = isCurrent() ? Number(data.today.slice(-2)) - 1 : data.days.length - 1;
    } catch {
      if (id !== request) return;
      error = 'checkInLoadFailed';
    }
    reading = false;
    render();
    if (!returning) (data ? grid.children[selection] : refresh).focus();
    return schedule();
  }

  async function makeUp() {
    if (busy() || !eligible()) return;
    if (observedDay !== utcDay()) return reloadMonth();
    const id = ++request, date = data.days[selection].date, today = data.today;
    saving = true;
    error = saved = '';
    render();
    try {
      const page = await invoke('make_up_check_in', { date, today });
      onChange();
      if (id !== request) return;
      if (!valid(page, data.month) || page.today !== today || page.days[selection].status !== 'makeup') {
        throw 'checkInUnconfirmed';
      }
      data = page;
      saved = date;
    } catch (err) {
      if (id !== request) return;
      error = ['checkInChanged', 'checkInLimit', 'checkInSaveFailed'].includes(err) ? err : 'checkInUnconfirmed';
      stale = error !== 'checkInSaveFailed';
    }
    saving = false;
    render();
    (stale ? refresh : error ? apply : grid.children[selection]).focus();
    return schedule();
  }

  $('#lex-check-in').onclick = () => { show(); return load(); };
  exit.onclick = () => back();
  refresh.onclick = reloadMonth;
  previous.onclick = () => { if (data && !previous.disabled) return load(shift(data.month, -1)); };
  next.onclick = () => { if (data && !next.disabled) return load(shift(data.month, 1)); };
  latest.onclick = () => load();
  apply.onclick = makeUp;
  return {
    leave, relabel: render,
    beginReturn() {
      if (saving || returning) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      if (!stale) error = 'sentenceReturnFailed';
      render();
      (stale ? refresh : exit).focus();
      schedule();
    },
  };
};
