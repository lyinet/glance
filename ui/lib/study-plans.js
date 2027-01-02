'use strict';

// The editor and the home view use the same saved UTC counters. Queue
// selection and the final limit check both belong to the native wordbook.
window.GlanceStudyPlans = function ({ $, msg, elem, invoke, view, midnight, openStats, start, validReviewDays }) {
  const load = window.GlanceReviewLoad({ $, msg, elem, midnight, validReviewDays });
  const apply = $('#load-apply');
  const tag = $('#plan-tag'), fresh = $('#plan-new'), review = $('#plan-review');
  const save = $('#plan-save'), remove = $('#plan-remove'), status = $('#plan-status');
  const home = $('#home-plans'), panel = $('#stats-plans');
  let tags = new Set(), plans = [], dirty = false, writing = false;
  let homeRequest = 0, homeTimer, writeRevision = 0, notice = null;

  function validPlans(rows) {
    const seen = new Set();
    return Array.isArray(rows) && rows.every(row => {
      if (!row || typeof row.tag !== 'string' || !row.tag.trim() || seen.has(row.tag)) return false;
      seen.add(row.tag);
      return [row.new_done, row.review_done, row.new_limit, row.review_limit]
        .every(n => Number.isSafeInteger(n) && n >= 0) && row.new_limit <= 999 && row.review_limit <= 999;
    });
  }

  function counter(isNew, done, limit) {
    const text = msg(isNew ? 'planNewProgress' : 'planReviewProgress', { done, limit });
    const node = elem('span', 'plan-count', text);
    if (done >= limit) node.append(elem('strong', '', msg('planReached')));
    return node;
  }

  function renderList(list, onHome) {
    const rows = plans.map(plan => {
      const row = elem('li');
      row.append(elem('bdi', '', '#' + plan.tag),
        counter(true, plan.new_done, plan.new_limit),
        counter(false, plan.review_done, plan.review_limit));
      const action = elem('button', 'ghost', msg(onHome ? 'queueStartAction' : 'edit'));
      action.setAttribute('aria-label', action.textContent + ' · #' + plan.tag);
      action.disabled = !onHome && writing;
      action.onclick = () => {
        if (onHome) return start(plan.tag);
        if (writing || panel.hidden) return;
        tag.value = plan.tag;
        selectTag();
        (fresh.disabled ? remove : fresh).focus();
      };
      row.append(action);
      return row;
    });
    list.replaceChildren(...rows);
    list.hidden = !rows.length;
  }

  function leaveHome() {
    ++homeRequest;
    clearTimeout(homeTimer);
  }

  async function refreshHome() {
    if (view() !== 'main') return;
    leaveHome();
    const request = homeRequest, end = midnight();
    const rows = await invoke('tag_plans').catch(() => null);
    if (request !== homeRequest || view() !== 'main') return;
    if (end !== midnight()) return refreshHome();
    const valid = validPlans(rows);
    home.hidden = false;
    $('#home-plan-error').hidden = valid;
    $('#home-plan-empty').hidden = !valid || !!rows.length;
    $('#home-plan-list').hidden = true;
    if (valid) {
      plans = rows;
      renderList($('#home-plan-list'), true);
    }
    const forecast = await invoke('review_workload').catch(() => null);
    if (request !== homeRequest || view() !== 'main') return;
    if (end !== midnight()) return refreshHome();
    const loaded = load.home(forecast);
    $('#home-load-refresh').hidden = loaded || !valid;
    if (loaded || (valid && plans.length)) homeTimer = setTimeout(refreshHome, Math.max(0, end - Date.now()));
  }

  function showNotice(getText = null, error = false) {
    notice = getText;
    status.textContent = notice?.() ?? '';
    status.classList.toggle('error', error);
  }

  function lockEditor() {
    const missing = !tags.has(tag.value);
    tag.disabled = writing;
    fresh.disabled = review.disabled = save.disabled = writing || missing;
    remove.disabled = writing;
    const current = plans.find(p => p.tag === tag.value);
    remove.hidden = !current;
    load.renderTag(tag.value, current, writing, missing);
    $('#plan-missing').hidden = !missing;
  }

  function selectTag() {
    const current = plans.find(p => p.tag === tag.value);
    fresh.value = String(current?.new_limit ?? 5);
    review.value = String(current?.review_limit ?? 15);
    dirty = false;
    for (const input of [fresh, review]) input.setAttribute('aria-invalid', 'false');
    lockEditor();
    showNotice();
  }

  function renderEditor() {
    const options = [...new Set([...tags, ...plans.map(p => p.tag)])].sort((a, b) => a.localeCompare(b));
    const selected = tag.value;
    tag.replaceChildren(...options.map(name => new Option('#' + name, name)));
    tag.value = options.includes(selected) ? selected : options[0] ?? '';
    $('#plan-editor').hidden = !options.length;
    $('#plan-no-tags').hidden = !!tags.size;
    $('#plan-empty').hidden = !tags.size || !!plans.length;
    if ((!dirty && !writing) || tag.value !== selected) selectTag();
    else lockEditor();
    renderList($('#stats-plan-list'), false);
    panel.hidden = false;
  }

  function loadStats(stats, revision) {
    load.stats(stats);
    tags = new Set(Object.keys(stats.tags ?? {}));
    if (revision === writeRevision) {
      if (!validPlans(stats.tag_plans ?? [])) {
        panel.hidden = false;
        $('#plan-editor').hidden = $('#stats-plan-list').hidden = true;
        $('#plan-no-tags').hidden = $('#plan-empty').hidden = true;
        showNotice(() => msg('planLoadFailed'), true);
        return;
      }
      plans = stats.tag_plans ?? [];
    }
    renderEditor();
  }

  async function change(deleting, suggested = false) {
    const name = tag.value;
    if (writing || view() !== 'stats' || panel.hidden || !name ||
        (deleting ? remove.hidden : save.disabled) || (suggested && apply.disabled)) return;
    const advice = suggested && load.suggestion(name);
    if (suggested && (!advice || midnight(Date.parse(advice.date)) !== midnight())) {
      apply.disabled = true;
      return showNotice(() => msg('loadChanged'), true);
    }
    if (!deleting && !suggested) {
      const invalid = [fresh, review].find(input => !/^\d+$/.test(input.value) || Number(input.value) > 999);
      if (invalid) {
        invalid.setAttribute('aria-invalid', 'true');
        showNotice(() => msg('planInvalid'), true);
        invalid.focus();
        return;
      }
    }
    const limits = deleting ? null : suggested ? advice.limits
      : { new_limit: Number(fresh.value), review_limit: Number(review.value) };
    const current = plans.find(p => p.tag === name);
    writing = true;
    lockEditor();
    renderList($('#stats-plan-list'), false);
    showNotice(() => msg('planSaving'));
    try {
      const rows = suggested ? await invoke('apply_load_suggestion', {
        tag: name, date: advice.date, limits,
        previous: current ? { new_limit: current.new_limit, review_limit: current.review_limit } : null,
      }) : await invoke('set_tag_plan', { tag: name, limits });
      if (!validPlans(rows)) throw new Error();
      if (suggested && !rows.some(p => p.tag === name && p.new_limit === limits.new_limit &&
          p.review_limit === limits.review_limit)) throw 'loadChanged';
      writeRevision++;
      plans = rows;
      dirty = false;
      writing = false;
      if (view() === 'stats') {
        renderEditor();
        showNotice(() => msg(deleting ? 'planRemoved' : 'planSaved'));
        if (deleting) (tag.value ? tag : $('#stats-refresh')).focus();
        if (suggested) tag.focus();
      } else if (view() === 'main') return refreshHome();
    } catch (err) {
      writing = false;
      if (view() !== 'stats') return;
      lockEditor();
      renderList($('#stats-plan-list'), false);
      if (err === 'loadChanged') {
        apply.disabled = true;
        return showNotice(() => msg('loadChanged'), true);
      }
      showNotice(() => msg(err === 'planTagMissing' ? 'planTagMissing' : 'planSaveFailed'), true);
    }
  }

  tag.onchange = selectTag;
  for (const input of [fresh, review]) {
    input.oninput = () => {
      dirty = true;
      input.setAttribute('aria-invalid', 'false');
      showNotice();
    };
    input.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing || event.repeat) return;
      event.preventDefault();
      return change(false);
    };
  }
  save.onclick = () => change(false);
  apply.onclick = () => change(false, true);
  remove.onclick = () => change(true);
  $('#home-plan-refresh').onclick = refreshHome;
  $('#home-load-refresh').onclick = refreshHome;
  $('#home-plan-manage').onclick = async () => {
    await openStats();
    if (view() === 'stats' && !panel.hidden && !$('#plan-editor').hidden) tag.focus();
  };

  return {
    refreshHome, leaveHome, loadStats,
    get revision() { return writeRevision; },
    leaveStats() { dirty = false; },
    relabel() {
      load.relabel();
      if (!home.hidden && $('#home-plan-error').hidden) renderList($('#home-plan-list'), true);
      if (!panel.hidden) {
        load.renderTag(tag.value, plans.find(p => p.tag === tag.value), writing, !tags.has(tag.value));
        renderList($('#stats-plan-list'), false);
        status.textContent = notice?.() ?? '';
      }
    },
  };
};
