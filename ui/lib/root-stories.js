'use strict';
window.GlanceRootStories = function ({ $, elem, msg, invoke, entries, show, back, queue, refresh }) {
  const { roots, byRoot, indexBook, analyze } = window.GlanceRootAnalysis;
  const get = name => $('#stories-' + name);
  const now = () => Math.floor(Date.now() / 1000);
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  let session;
  const locked = () => !session || session.busy || session.returning;

  function go(id, source = null) {
    if (locked()) return;
    session.source = source;
    session.id = id;
    session.result = null;
    session.failedBack = false;
    render();
    get('heading').focus();
  }

  function showIndex() {
    const groups = session.book.groups;
    const sorted = [...roots].sort((a, b) =>
      groups.get(b.id).length - groups.get(a.id).length || a.id.localeCompare(b.id, 'en'));
    get('list').replaceChildren(...sorted.map(({ id, meaning }) => {
      const button = elem('button', 'part-group');
      button.dataset.root = id;
      button.disabled = locked();
      button.append(elem('b', '', id), elem('span', '', msg(meaning)),
        elem('small', '', msg('storyMatches', { count: groups.get(id).length })));
      button.onclick = () => go(id);
      return button;
    }));
  }

  function renderSplit(card) {
    get('split').replaceChildren(...card.parts.map(part => {
      const item = elem('li');
      const piece = elem(part.root ? 'button' : 'div', 'piece');
      const text = elem('b', '', part.text);
      text.lang = 'en';
      piece.append(text, elem('small', '', msg(part.meaning)));
      if (part.root) {
        piece.setAttribute('aria-pressed', String(session.id === part.root));
        piece.disabled = locked();
        piece.onclick = () => go(part.root, session.source);
      }
      item.append(piece);
      return item;
    }));
  }

  function family() {
    const { book, id, source } = session;
    return book.groups.get(id).filter(card => card !== source);
  }

  function eligible(entry) {
    return !entry.archived && entry.stage < 8 && entry.due > now() &&
      [entry.added, entry.due, entry.reviews].every(valid) && !session.changed.has(entry);
  }

  function showFamily() {
    const { id, result, changed } = session;
    const cards = family();
    get('count').textContent = msg('storyFamily', { root: id, count: cards.length });
    get('empty').hidden = !!cards.length;
    get('words').replaceChildren(...cards.map(card => {
      const { entry } = card;
      const button = elem('button', 'story-word');
      button.disabled = locked();
      const label = elem('b', '', entry.word);
      label.lang = 'en';
      button.append(label);
      if (changed.has(entry)) button.append(elem('small', '', msg('storyChanged')));
      else if (entry.stage >= 8) button.append(elem('small', '', msg('mastered')));
      else if (entry.due <= now()) button.append(elem('small', '', msg('storyDue')));
      button.onclick = () => go(id, card);
      return button;
    }));
    const count = cards.filter(c => eligible(c.entry)).length;
    get('add').disabled = locked() || !count;
    get('add').textContent = result?.failed && count ? msg('storyRetry', { count }) : msg('storyAdd', { count });
    get('queue').disabled = locked();
    get('status').classList.toggle('warn', !!(result?.failed || result?.stale));
    get('status').textContent = session.busy ? msg('storySaving') : !result ? ''
      : msg('storyResult', { added: result.added, failed: result.failed, changed: result.stale });
  }

  function render() {
    const { book, source, id } = session;
    const detail = !!id || !!source;
    get('back').disabled = get('all').disabled = locked();
    get('index').hidden = detail;
    get('all').hidden = !detail;
    get('detail').hidden = !detail;
    get('cache').textContent = book.unavailable ? msg('storyNoCache') : '';
    get('error').textContent = session.failedBack ? msg('sentenceReturnFailed') : '';
    if (!detail) return showIndex();
    get('heading').textContent = source ? source.entry.word : id;
    get('unknown').hidden = !!id;
    get('family').hidden = get('memory').hidden = get('split').hidden = !id;
    get('example').textContent = '';
    if (!id) return;
    const item = byRoot.get(id);
    const example = item.words.find(split => split.includes('+')).replaceAll('+', '');
    if (!source) get('example').textContent = msg('storyExample', { word: example });
    renderSplit(source || analyze(example));
    get('meaning').textContent = msg('storyRoot', { root: id, meaning: msg(item.meaning) });
    get('tip').textContent = msg(item.hint);
    showFamily();
  }

  function open(entry) {
    const book = indexBook(entries());
    session = { book, origin: entry, changed: new Set(), busy: false, returning: false };
    show();
    if (entry) {
      const card = book.cards.get(entry.word.trim().toLowerCase()) || { entry, ...analyze(entry.word) };
      return go(card.ids?.[0], card);
    }
    render();
    get('list').firstElementChild.focus();
  }

  // Use the same guarded ungraded schedule change as sentence writing.
  // Each receipt stands on its own, so a partial retry skips confirmed cards.
  async function enqueue() {
    if (locked() || !session.id) return;
    const pending = family().map(card => card.entry).filter(eligible);
    if (!pending.length) return;
    const run = session;
    run.busy = true;
    run.result = { added: 0, failed: 0, stale: 0 };
    render();
    for (const entry of pending) {
      if (session !== run) return;
      if (!eligible(entry)) continue;
      const { word, added, due, reviews } = entry;
      try {
        const saved = await invoke('queue_writing_miss', { marker: { word, added, due, reviews } });
        if (saved?.word !== word || saved.added !== added || saved.reviews !== reviews ||
            !valid(saved.due) || saved.due > due || saved.due > now()) throw new Error();
        entry.due = saved.due;
        run.result.added++;
        refresh();
      } catch (error) {
        if (error === 'writingChanged') {
          run.changed.add(entry);
          run.result.stale++;
        } else run.result.failed++;
      }
    }
    if (session !== run) return;
    run.busy = false;
    render();
    (get('add').disabled ? get('queue') : get('add')).focus();
  }

  $('#lex-stories').onclick = () => open(null);
  get('all').onclick = () => {
    if (locked()) return;
    const id = session.id;
    session.source = session.id = null;
    render();
    const items = Array.from(get('list').children);
    (items.find(button => button.dataset.root === id) || items[0]).focus();
  };
  get('add').onclick = enqueue;
  get('queue').onclick = () => { if (!locked() && session.id) return queue(); };
  get('back').onclick = () => {
    if (!locked()) return back(session.origin, session.changed.size > 0);
  };
  return {
    open, relabel: render,
    beginReturn() {
      if (locked()) return false;
      session.returning = true;
      render();
      return true;
    },
    returnFailed() {
      session.returning = false;
      session.failedBack = true;
      render();
      get('back').focus();
    },
    leave() {
      session = null;
      for (const id of ['list', 'words', 'split']) get(id).replaceChildren();
    },
  };
};
