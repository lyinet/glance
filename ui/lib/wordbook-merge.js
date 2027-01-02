'use strict';

window.GlanceWordbookMerge = function ({ $, elem, msg, invoke, locale, busy, begin, discard, commit }) {
  const panel = $('#merge-panel'), trigger = $('#lex-merge'), check = $('#merge-check');
  const source = $('#merge-source'), first = $('#merge-first'), second = $('#merge-second');
  const apply = $('#merge-apply'), meaning = $('#merge-meaning'), progress = $('#merge-progress');
  const prev = $('#merge-prev'), next = $('#merge-next'), items = $('#merge-items');
  const pageSize = 12, exceptions = new Map();
  let generation = 0, preview = null, offset = 0, status = '', loading = false;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  function validVersion(v) {
    return v && typeof v.gloss === 'string' && typeof v.definition === 'string' &&
      typeof v.last_grade === 'string' && typeof v.dictation_drill === 'boolean' &&
      [v.stage, v.reviews, v.echoes, v.lapses, v.miss_streak, v.correct_streak].every(count) &&
      [v.due, v.mastered_at, v.last_forgot].every(t => count(t) && t <= 253402300799) &&
      Number.isFinite(v.interval_days) && Number.isFinite(v.ease);
  }
  function validRows(rows, remaining) {
    return Array.isArray(rows) && rows.length === Math.min(pageSize, remaining) &&
      rows.every(r => r && typeof r.word === 'string' && r.word.trim() &&
        [r.meaning, r.progress, r.protected].every(v => typeof v === 'boolean') &&
        validVersion(r.first) && validVersion(r.second));
  }
  function validPreview(p) {
    return p && count(p.id) && p.id > 0 &&
      [p.added, p.meanings, p.progress, p.both, p.internal, p.protected, p.duplicates].every(count) &&
      p.both <= Math.min(p.meanings, p.progress) && p.meanings + p.progress - p.both <= p.duplicates &&
      validRows(p.rows, p.duplicates);
  }
  function say(key, error = false) {
    status = key;
    $('#merge-status').textContent = key ? msg(key) : '';
    $('#merge-status').classList.toggle('err', error);
  }
  function reset() {
    generation++;
    if (preview) discard(preview.id);
    preview = null;
    exceptions.clear();
    offset = 0;
    check.disabled = loading = false;
    apply.disabled = $('#merge-results').hidden = true;
    items.replaceChildren();
    say('');
  }
  function close() {
    reset();
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    first.value = second.value = '';
    first.hidden = true;
    source.value = 'local';
  }
  function dismiss() {
    close();
    trigger.focus();
  }
  function defaults() { return { meaning: meaning.value, progress: progress.value }; }
  function resolve({ meaning, progress }) {
    const base = defaults();
    return { meaning: meaning || base.meaning, progress: progress || base.progress };
  }
  function updateAction() {
    if (!preview) return;
    let merged = 0;
    if (source.value === 'local') {
      const base = defaults();
      const m = base.meaning === 'second', p = base.progress === 'second';
      merged = (m ? preview.meanings : 0) + (p ? preview.progress : 0) - (m && p ? preview.both : 0);
      for (const choice of exceptions.values()) {
        const changes = policy => Number((choice.hasMeaning && policy.meaning === 'second') ||
          (choice.hasProgress && policy.progress === 'second'));
        merged += changes(resolve(choice)) - changes(base);
      }
    }
    const added = preview.added;
    apply.disabled = loading || !(added || merged);
    $('#merge-action').textContent = added || merged ? msg('mergeAction', { added, merged }) : msg('mergeUnchanged');
  }
  function selector(row, index, field, label) {
    const control = elem('select');
    control.setAttribute('aria-label', row.word + ' · ' + msg(label));
    for (const [value, key] of [['', 'mergeDefault'], ['first', 'mergeFirst'], ['second', 'mergeSecond']]) {
      const option = elem('option', '', msg(key));
      option.value = value;
      control.append(option);
    }
    control.value = exceptions.get(index)?.[field] || '';
    control.onchange = () => {
      const choice = exceptions.get(index) || { hasMeaning: row.meaning, hasProgress: row.progress };
      choice[field] = control.value;
      if (choice.meaning || choice.progress) exceptions.set(index, choice);
      else exceptions.delete(index);
      updateAction();
    };
    const wrap = elem('label');
    wrap.append(elem('span', '', msg(label)), control);
    return wrap;
  }
  function version(v, label) {
    const card = elem('article');
    const stamp = t => t ? new Date(t * 1000).toLocaleString(locale()) : '—';
    card.append(elem('b', '', msg(label)), elem('p', '', v.gloss || '—'));
    if (v.definition) card.append(elem('p', '', v.definition));
    card.append(elem('p', '', msg('mergeSchedule', { ...v, due: stamp(v.due) })));
    const grade = ['again', 'hard', 'good', 'easy'].includes(v.last_grade) ? msg(v.last_grade) : v.last_grade || '—';
    card.append(elem('p', '', msg('mergeDetails', { ...v, grade, forgot: stamp(v.last_forgot), mastered: stamp(v.mastered_at) })));
    if (v.dictation_drill) card.append(elem('small', '', msg('mergeDrill')));
    return card;
  }
  function render() {
    $('#merge-status').textContent = status ? msg(status) : '';
    if (!preview) return;
    $('#merge-results').hidden = false;
    $('#merge-summary').textContent = msg('mergeSummary', preview);
    $('#merge-policies').hidden = !(preview.meanings || preview.progress);
    meaning.disabled = !preview.meanings;
    progress.disabled = !preview.progress;
    items.replaceChildren(...preview.rows.map((row, i) => {
      const item = elem('li'), names = [];
      if (row.meaning) names.push(msg('mergeMeaning'));
      if (row.progress) names.push(msg('mergeProgress'));
      if (!names.length) names.push(msg('mergeIdentical'));
      if (row.protected) names.push(msg('mergeProtected'));
      item.append(elem('strong', '', row.word), elem('small', '', names.join(' · ')));
      if (row.meaning || row.progress) {
        const pair = elem('div', 'merge-pair');
        pair.append(version(row.first, 'mergeFirst'), version(row.second, 'mergeSecond'));
        item.append(pair);
        if (!row.protected) {
          const options = elem('div', 'merge-sources');
          if (row.meaning) options.append(selector(row, offset + i, 'meaning', 'mergeMeaning'));
          if (row.progress) options.append(selector(row, offset + i, 'progress', 'mergeProgress'));
          item.append(options);
        }
      }
      return item;
    }));
    const end = offset + preview.rows.length;
    $('#merge-range').textContent = msg('batchRange', { from: offset + 1, to: end, total: preview.duplicates });
    $('#merge-pages').hidden = preview.duplicates <= pageSize;
    prev.disabled = loading || !offset;
    next.disabled = loading || end >= preview.duplicates;
    updateAction();
  }
  async function page(start) {
    if (!preview || loading || busy()) return;
    const request = ++generation;
    loading = prev.disabled = next.disabled = apply.disabled = true;
    say('wordChecking');
    try {
      const rows = await invoke('wordbook_merge_page', { id: preview.id, offset: start });
      if (generation !== request) return;
      if (!validRows(rows, preview.duplicates - start)) throw new Error();
      preview.rows = rows;
      offset = start;
      loading = false;
      say('');
      render();
      panel.scrollTop = 0;
    } catch (err) {
      if (generation !== request) return;
      reset();
      say(err === 'expired' ? 'wordExpired' : 'mergeFailed', true);
    }
  }
  async function read(file) {
    if (file.size > 20 * 1024 * 1024) throw 'limit';
    try { return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
    catch { throw 'read'; }
  }
  check.onclick = async () => {
    if (panel.hidden || check.disabled || busy()) return;
    reset();
    const a = source.value === 'file' ? first.files?.[0] : null, b = second.files?.[0];
    if (!b || (source.value === 'file' && !a)) return say('mergeMissing', true);
    const request = generation;
    check.disabled = true;
    say('wordChecking');
    try {
      const left = a ? await read(a) : null;
      if (generation !== request) return;
      const right = await read(b);
      if (generation !== request) return;
      const data = await invoke('preview_wordbook_merge', { first: left, second: right });
      if (generation !== request || !validPreview(data)) {
        if (count(data?.id)) discard(data.id);
        if (generation === request) say('mergeFailed', true);
        return;
      }
      preview = data;
      meaning.value = progress.value = 'first';
      say('');
      render();
    } catch (err) {
      if (generation === request) say(err === 'limit' ? 'wordLimit' : err === 'read' ? 'wordReadError'
        : err === 'empty' ? 'mergeEmpty' : err === 'expired' ? 'wordExpired'
        : err === 'invalid' ? 'mergeInvalid' : 'mergeFailed', true);
    } finally { if (generation === request) check.disabled = false; }
  };
  apply.onclick = () => {
    if (!preview || apply.disabled || busy()) return;
    const id = preview.id;
    preview = null;
    return commit({ id, policy: defaults(), overrides: Array.from(exceptions, ([i, choice]) => [i, resolve(choice)]) });
  };
  trigger.onclick = () => {
    if (busy()) return;
    if (!panel.hidden) return dismiss();
    begin();
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    source.focus();
  };
  first.onchange = second.onchange = reset;
  source.onchange = () => {
    reset();
    first.hidden = source.value !== 'file';
    first.value = '';
  };
  meaning.onchange = progress.onchange = updateAction;
  prev.onclick = () => !prev.disabled && page(offset - pageSize);
  next.onclick = () => !next.disabled && page(offset + pageSize);
  $('#merge-close').onclick = dismiss;
  return { close, relabel: render, escape() { if (panel.hidden) return false; dismiss(); return true; } };
};
