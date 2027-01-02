'use strict';

// A saved deck owns a filter, never a copy of the review cards.
window.GlanceReviewDecks = function ({ $, msg, invoke, tags, tagLabel, start }) {
  const toggle = $('#lex-decks'), panel = $('#review-decks'), editor = $('#deck-editor');
  const choice = $('#deck-choice'), name = $('#deck-name'), tag = $('#deck-tag');
  const band = $('#deck-band'), due = $('#deck-due'), count = $('#deck-count');
  const save = $('#deck-save'), remove = $('#deck-remove'), confirm = $('#deck-confirm');
  const cancel = $('#deck-cancel'), begin = $('#deck-start'), refresh = $('#deck-refresh');
  const status = $('#deck-status');
  let decks = [], selected = null, counts = null, notice = null;
  let session = 0, request = 0, write = null, confirming = false, stale = false;

  function filter() {
    return { tag: tag.value || null, band: band.value === '' ? null : Number(band.value), due: due.value };
  }

  function clean() {
    const f = filter(), saved = selected?.filter;
    return selected && selected.name === name.value.trim() &&
      saved.tag === f.tag && saved.band === f.band && saved.due === f.due;
  }

  function showNotice(label = null, error = false) {
    notice = label;
    status.textContent = label?.() ?? '';
    status.classList.toggle('error', error);
  }

  function render() {
    const busy = !!write || confirming;
    for (const field of [choice, name, tag, band, due]) field.disabled = busy;
    refresh.disabled = busy;
    save.disabled = busy || stale || !!clean();
    remove.hidden = !selected || confirming;
    remove.disabled = !!write || stale || !clean();
    confirm.hidden = cancel.hidden = !confirming;
    confirm.disabled = cancel.disabled = !!write;
    begin.disabled = busy || stale || !clean() || !counts?.ready_count;
    count.classList.toggle('error', counts === false);
    count.textContent = counts === null ? msg('deckLoading') : counts === false ? msg('deckPreviewFailed')
      : !counts.matched ? msg('deckNone') : !counts.ready_count ? msg('planNoneLeft')
      : msg('deckCount', { matched: counts.matched, ready: counts.ready_count });
  }

  function renderChoices() {
    choice.replaceChildren(new Option(msg('deckNew'), ''), ...decks.map(d => new Option(d.name, d.name)));
    choice.value = selected?.name ?? '';
  }

  function renderTags(value) {
    // Retain a vanished tag as a zero-match rule, never broaden to the whole book.
    const options = new Set(tags());
    if (value) options.add(value);
    tag.replaceChildren(new Option(msg('allTags'), ''), ...Array.from(options, t => new Option(tagLabel(t), t)));
    tag.value = value;
  }

  async function preview() {
    const id = ++request;
    counts = null;
    render();
    const result = await invoke('preview_review_deck', { filter: filter() }).catch(() => null);
    if (id !== request) return;
    counts = Number.isSafeInteger(result?.matched) && Number.isSafeInteger(result.ready_count) &&
      result.ready_count >= 0 && result.ready_count <= result.matched ? result : false;
    render();
  }

  function select(deck, feedback) {
    selected = deck ?? null;
    confirming = stale = false;
    renderChoices();
    name.value = selected?.name ?? '';
    name.setAttribute('aria-invalid', 'false');
    renderTags(selected?.filter.tag ?? '');
    band.value = String(selected?.filter.band ?? '');
    due.value = selected?.filter.due ?? 'now';
    showNotice(feedback ?? (!decks.length ? () => msg('deckEmpty') : null));
    return preview();
  }

  async function open(preferred) {
    const id = ++session;
    ++request;
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    editor.hidden = refresh.disabled = true;
    showNotice(() => msg('deckLoading'));
    // Reopening while a write is in flight must observe its result.
    if (write) await write.catch(() => {});
    if (id !== session) return;
    const rows = await invoke('review_decks').catch(() => null);
    if (id !== session) return;
    refresh.disabled = false;
    if (!Array.isArray(rows) || !rows.every(d => typeof d?.name === 'string' && d.filter)) {
      showNotice(() => msg('deckLoadFailed'), true);
      return refresh.focus();
    }
    decks = rows;
    editor.hidden = false;
    const ready = select(decks.find(d => d.name === preferred) ?? decks[0]);
    (selected ? choice : name).focus();
    return ready;
  }

  function close() {
    ++session;
    ++request;
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  }

  function changed() {
    name.setAttribute('aria-invalid', 'false');
    if (!stale) showNotice(clean() ? null : () => msg('deckDraft'));
    render();
  }

  async function persist(deleting) {
    if (panel.hidden || editor.hidden || write || stale || deleting !== confirming || (!deleting && save.disabled)) return;
    const id = session;
    const deck = deleting ? null : { name: name.value.trim(), filter: filter() };
    if (deck && (!deck.name || [...deck.name].length > 48)) {
      showNotice(() => msg('deckInvalidName'), true);
      name.setAttribute('aria-invalid', 'true');
      return name.focus();
    }
    const pending = invoke('save_review_deck', { previous: selected, deck });
    write = pending;
    showNotice(() => msg('deckSaving'));
    render();
    try {
      const rows = await pending;
      if (id !== session) return;
      if (!Array.isArray(rows)) throw 'deckSaveFailed';
      write = null;
      decks = rows;
      const saved = deck && rows.find(d => d.name === deck.name);
      const ready = select(saved, deleting ? () => msg('deckDeleted') : () => msg('deckSaved'));
      (saved ? choice : name).focus();
      return ready;
    } catch (err) {
      if (id !== session) return;
      confirming = false;
      stale = err === 'deckChanged';
      const key = ['deckChanged', 'deckDuplicate', 'deckInvalidName', 'deckInvalidFilter'].includes(err)
        ? err : 'deckSaveFailed';
      showNotice(() => msg(key), true);
      if (key === 'deckDuplicate' || key === 'deckInvalidName') name.setAttribute('aria-invalid', 'true');
    } finally {
      if (write === pending) write = null;
      if (id === session) {
        render();
        if (stale) refresh.focus();
        else if (name.getAttribute('aria-invalid') === 'true') name.focus();
      }
    }
  }

  toggle.onclick = () => panel.hidden ? open() : close();
  refresh.onclick = () => {
    if (refresh.disabled) return;
    if (editor.hidden || stale) return open(selected?.name);
    renderTags(tag.value);
    return preview();
  };
  choice.onchange = () => select(decks.find(d => d.name === choice.value));
  name.oninput = changed;
  for (const field of [tag, band, due]) field.onchange = () => { changed(); return preview(); };
  save.onclick = () => persist(false);
  remove.onclick = () => {
    if (remove.disabled || !selected) return;
    confirming = true;
    showNotice(() => msg('deckDeletePrompt', { name: selected.name }));
    render();
    cancel.focus();
  };
  cancel.onclick = () => {
    confirming = false;
    showNotice();
    render();
    remove.focus();
  };
  confirm.onclick = () => persist(true);
  begin.onclick = () => {
    if (!panel.hidden && !editor.hidden && !begin.disabled && clean()) return start(selected);
  };

  async function round(deck) {
    const data = await invoke('echo_deck', { deck });
    const cards = data?.round?.cards;
    if (!Array.isArray(cards) || !data.round.progress || !Array.isArray(data.checks) ||
        !Number.isSafeInteger(data.ready_count) || cards.length !== Math.min(data.ready_count, 30) ||
        cards.length !== data.checks.length || cards.some((c, i) => c.word !== data.checks[i]?.word ||
          c.added !== data.checks[i].added || !Array.isArray(c.sightings))) throw 'reviewLoadFailed';
    return data;
  }

  return {
    open, close, round,
    escape() {
      if (panel.hidden) return false;
      if (confirming && !write) cancel.onclick();
      else { close(); toggle.focus(); }
      return true;
    },
    relabel() {
      if (panel.hidden) return;
      status.textContent = notice?.() ?? '';
      if (editor.hidden) return;
      renderChoices();
      renderTags(tag.value);
      render();
    },
  };
};
