'use strict';

window.GlanceReader = function ({ mistakes, $, elem, msg, invoke, entries, show, back, rememberWord, queue, onFinished }) {
  const { create, context, limit, pageSize } = window.GlanceArticle;
  const storageKey = 'glance.reader.v1';
  const get = key => $('#reader-' + key);
  const input = get('input'), file = get('file'), text = get('text');
  const add = get('add'), manual = get('manual'), card = get('card');
  let article, selected, buttons = [], warning = '', storageError = false;
  let returning = false, saving = false, importing = false, confirming = false, fileRequest = 0, scrollTimer;
  const busy = () => saving || returning || guide.busy;
  const reading = () => article && !get('page').hidden;
  const quiz = window.GlanceReaderQuiz({ mistakes, $, elem, msg, invoke, save: saveMiss, resume, queue });
  const guide = window.GlanceReadingGuide({ $, elem, msg, invoke, save: savePreview, resume: resumeGuide, controls });
  const stateLabel = state => state === 'fresh' ? msg('readerFresh') : state === 'learning' ? msg('learning')
    : state === 'archived' ? msg('archived') : msg('mastered');

  function notice() {
    get('warning').textContent = [warning && msg(warning), storageError && msg('readerStorageFailed')].filter(Boolean).join(' ');
  }

  function persist() {
    clearTimeout(scrollTimer);
    if (!article) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(article.snapshot()));
      storageError = false;
    } catch {
      storageError = true;
    }
    notice();
  }

  function controls() {
    get('new').hidden = get('clear').hidden = !reading();
    get('clear').textContent = confirming ? msg('readerConfirm') : msg('readerClear');
    get('cancel').hidden = !article;
    get('start').disabled = input.disabled = importing || busy();
    for (const key of ['new', 'clear', 'next', 'finish', 'open', 'quiz', 'guide']) get(key).disabled = busy();
    get('prev').disabled = busy() || !article?.page;
    get('back').disabled = busy();
    manual.disabled = busy();
    add.disabled = busy() || !selected || !(selected.definition || manual.value.trim());
    notice();
  }

  function summary() {
    const { counts, page, pages, looked, added, finished } = article;
    get('stats').replaceChildren(elem('strong', '', msg('readerCounts', counts)),
      elem('span', '', msg('readerActivity', { ...counts, lookups: looked.size, added: added.size })));
    get('progress').textContent = msg('readerProgress', { page: page + 1, pages });
    get('next').hidden = page === pages - 1;
    get('finish').hidden = page !== pages - 1;
    get('finish').textContent = finished ? msg('readerFinished') : msg('readerFinish');
  }

  function showCard() {
    card.hidden = !selected;
    if (!selected) return;
    const { token, definition, error, added } = selected;
    const { entry, state, word } = token.form;
    get('word').textContent = word;
    get('state').textContent = added ? msg('readerAdded') : stateLabel(state);
    get('meaning').textContent = definition || (error ? msg(error) : msg('readerLooking'));
    manual.hidden = !!entry || !error;
    add.hidden = !!entry || !(error || definition);
    controls();
  }

  function markWords() {
    const { hardAt, hard } = window.GlanceParagraphAnalysis.measure(article);
    const note = get('difficulty');
    note.hidden = !hard;
    note.textContent = hard ? msg('guideMarks', { count: hard }) : '';
    const first = article.page * pageSize;
    for (const [offset, { node, token }] of buttons.entries()) {
      const { state } = token.form;
      const number = hardAt[first + offset];
      const start = number && (!offset || number !== hardAt[first + offset - 1]);
      node.className = 'reader-token ' + state;
      node.classList.toggle('reader-hard', !!number);
      node.classList.toggle('reader-hard-start', !!start);
      const label = msg('readerWordLabel', { word: token.raw, state: stateLabel(state) });
      node.setAttribute('aria-label', start ? msg('guideHardLabel', { number, label }) : label);
      node.setAttribute('aria-pressed', String(token === selected?.token));
    }
  }

  function move(index, focus) {
    const first = article.page * pageSize;
    const next = buttons[index - first]?.node;
    if (!next) return;
    buttons[article.index - first].node.tabIndex = -1;
    article.index = index;
    next.tabIndex = 0;
    if (focus) next.focus();
  }

  async function lookup(index) {
    if (!reading() || busy()) return;
    move(index, false);
    const token = article.tokens[index], { word, entry } = token.form;
    confirming = false;
    warning = manual.value = '';
    const request = selected = { token, definition: entry?.definition?.trim() || entry?.gloss?.trim() };
    markWords();
    showCard();
    persist();
    try {
      if (!request.definition) {
        const result = await invoke('reading_lookup', { word });
        if (selected !== request) return;
        if (typeof result !== 'string' || !result.trim()) throw 'readerLookupFailed';
        request.definition = result.trim();
        if (!entry) {
          const meaning = window.GlanceReadingQuiz.gloss(request.definition, word);
          article.meanings.delete(token.form.key);
          if (meaning) article.meanings.set(token.form.key, meaning);
        }
      }
      article.looked.add(token.form.key);
      persist();
      summary();
    } catch (err) {
      if (selected !== request) return;
      request.error = ['dictionaryMiss', 'dictionaryMissing', 'dictionaryInvalid'].includes(err) ? err : 'readerLookupFailed';
    }
    showCard();
  }

  async function saveWord(token, definition) {
    const word = token.form.word;
    const result = await invoke('add_reading_word', { word, definition, sentence: context(article.text, token) });
    if (result?.entry?.word !== word || typeof result.added !== 'boolean') throw 'readerSaveFailed';
    rememberWord(word);
    // A native write can outlive the card or guide. Keep the article locked
    // until its receipt has updated the bookmark and word states.
    article.include(result.entry);
    if (result.added) article.added.add(token.form.key);
    persist();
    return result;
  }

  async function savePreview(token, definition) {
    if (!guide.active || saving || !article || token.form.entry) throw 'readerSaveFailed';
    saving = true;
    try {
      return (await saveWord(token, definition)).added;
    } finally {
      saving = false;
      if (reading()) { markWords(); summary(); controls(); }
      else if (!guide.active) article = null;
    }
  }

  async function collect() {
    if (!selected || selected.token.form.entry || busy()) return;
    const request = selected, token = request.token;
    const definition = request.definition || manual.value.trim();
    if (!definition || add.hidden) return;
    saving = true;
    warning = '';
    controls();
    try {
      const result = await saveWord(token, definition);
      request.added = result.added;
      request.definition = result.entry.definition || result.entry.gloss || definition;
    } catch {
      warning = 'readerSaveFailed';
    } finally {
      saving = false;
      if (reading()) {
        markWords();
        summary();
        showCard();
        if (!selected) controls();
        else if (add.hidden) buttons[article.index % pageSize].node.focus({ preventScroll: true });
      } else article = null;
    }
  }

  function resetSelection() {
    selected = null;
    confirming = false;
    card.hidden = true;
    manual.value = get('meaning').textContent = get('word').textContent = '';
  }

  async function saveMiss(miss) {
    if (busy() || !quiz.active) throw 'quizChanged';
    saving = true;
    controls();
    try {
      const result = await invoke('queue_reading_miss', { miss });
      if (result?.entry?.word !== miss.word || result.entry.reading_quiz !== true ||
          typeof result.added !== 'boolean') throw 'quizFailed';
      article.include(result.entry);
      if (!miss.marker) {
        article.added.add(miss.word);
        rememberWord(miss.word);
      }
      persist();
    } finally {
      saving = false;
      if (reading()) { markWords(); summary(); }
      else if (!quiz.active) article = null;
      controls();
    }
  }

  function resume() {
    if (busy() || !quiz.active) return;
    quiz.close();
    drawPage();
    get('quiz').focus({ preventScroll: true });
  }

  function resumeGuide(index) {
    if (busy() || !guide.active) return;
    guide.close();
    if (index !== undefined) {
      article.index = index;
      article.scroll = 0;
    }
    drawPage();
    if (index === undefined) return get('guide').focus({ preventScroll: true });
    buttons[index % pageSize].node.scrollIntoView({ block: 'center' });
    article.scroll = text.scrollTop;
    persist();
  }

  function drawPage() {
    resetSelection();
    get('editor').hidden = true;
    get('page').hidden = false;
    const { tokens, page, index } = article;
    const first = page * pageSize, end = Math.min(first + pageSize, tokens.length);
    let offset = first ? tokens[first].start : 0;
    text.replaceChildren();
    buttons = [];
    for (let i = first; i < end; i++) {
      const token = tokens[i], node = elem('button', '', token.raw);
      node.tabIndex = i === index ? 0 : -1;
      node.onclick = () => lookup(i);
      node.onkeydown = event => {
        if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.isComposing || busy()) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        move(i + (event.key === 'ArrowLeft' ? -1 : 1), true);
      };
      text.append(article.text.slice(offset, token.start), node);
      offset = token.start + token.raw.length;
      buttons.push({ node, token });
    }
    text.append(article.text.slice(offset, tokens[end]?.start));
    markWords();
    summary();
    controls();
    text.scrollTop = article.scroll;
    buttons[index - first].node.focus({ preventScroll: true });
  }

  function go(page) {
    if (busy() || !reading() || page < 0 || page >= article.pages) return;
    warning = '';
    article.index = page * pageSize;
    article.scroll = 0;
    drawPage();
    persist();
  }

  function edit() {
    resetSelection();
    get('editor').hidden = false;
    get('page').hidden = true;
    input.value = file.value = '';
    controls();
    input.focus();
  }

  function stopImport() {
    fileRequest++;
    importing = false;
    file.value = '';
  }

  function cancel() {
    if (!article || busy()) return;
    stopImport();
    warning = input.value = '';
    drawPage();
  }

  $('#lex-reader').onclick = () => {
    show();
    warning = '';
    if (saving) return drawPage();
    storageError = false;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw !== null) {
        const saved = JSON.parse(raw);
        article = create(saved.text, entries(), saved);
        drawPage();
        persist();
        return;
      }
    } catch {
      article = null;
      warning = 'readerRestoreFailed';
    }
    edit();
  };
  get('new').onclick = () => {
    if (busy() || !reading()) return;
    persist();
    warning = '';
    edit();
  };
  get('cancel').onclick = cancel;
  get('clear').onclick = () => {
    if (busy() || !reading()) return;
    if (!confirming) {
      confirming = true;
      controls();
      return;
    }
    try { window.localStorage.removeItem(storageKey); }
    catch { storageError = true; controls(); return; }
    clearTimeout(scrollTimer);
    storageError = false;
    article = null;
    buttons = [];
    text.replaceChildren();
    warning = '';
    edit();
  };
  get('open').onclick = () => { if (!busy()) file.click(); };
  file.onchange = async () => {
    const source = file.files?.[0];
    if (!source || busy()) return;
    const ticket = ++fileRequest;
    file.value = warning = '';
    importing = true;
    controls();
    try {
      if (source.size > limit) throw 'readerTooLarge';
      const bytes = await source.arrayBuffer();
      if (ticket !== fileRequest) return;
      const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      create(value, []); // Reject binary and empty files before replacing the draft.
      input.value = value;
    } catch (error) {
      if (ticket !== fileRequest) return;
      warning = error === 'readerTooLarge' ? error : 'readerInvalid';
    }
    importing = false;
    controls();
    (warning ? get('open') : get('start')).focus();
  };
  get('start').onclick = () => {
    if (busy() || importing || get('editor').hidden) return;
    try {
      article = create(input.value, entries());
    } catch (error) {
      warning = error === 'readerTooLarge' ? error : 'readerInvalid';
      notice();
      return;
    }
    input.value = warning = '';
    drawPage();
    persist();
  };
  get('prev').onclick = () => go(article.page - 1);
  get('next').onclick = () => go(article.page + 1);
  get('guide').onclick = () => {
    if (busy() || !reading()) return;
    resetSelection();
    warning = '';
    persist();
    get('page').hidden = true;
    controls();
    return guide.open(article);
  };
  get('quiz').onclick = () => {
    if (busy() || !reading()) return;
    resetSelection();
    warning = '';
    persist();
    get('page').hidden = true;
    controls();
    return quiz.start(article);
  };
  get('finish').onclick = () => {
    if (busy() || !reading() || get('finish').hidden) return;
    article.finished = !article.finished;
    if (!article.finished) return go(0);
    summary();
    persist();
    return onFinished(article.text);
  };
  manual.oninput = controls;
  add.onclick = collect;
  text.onscroll = () => {
    if (!reading() || text.scrollTop === article.scroll) return;
    article.scroll = text.scrollTop;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(persist, 300);
  };
  window.addEventListener('pagehide', () => { if (reading()) persist(); });
  const exit = () => {
    if (busy()) return;
    if (guide.active) return resumeGuide();
    if (quiz.active) return resume();
    if (article && !reading()) return cancel();
    return back();
  };
  get('back').onclick = exit;
  return {
    back: exit,
    // A pre-badge bookmark can prove completion of the latest article only.
    finishedText() {
      try {
        const saved = JSON.parse(window.localStorage.getItem(storageKey));
        if (saved?.finished === true) return create(saved.text, []).text;
      } catch { /* The reader reports invalid bookmarks when opened. */ }
      return null;
    },
    beginReturn() {
      if (busy()) return false;
      returning = true;
      controls();
      return true;
    },
    returnFailed() {
      returning = false;
      warning = 'sentenceReturnFailed';
      controls();
      get('back').focus();
    },
    leave() {
      if (article) persist();
      guide.close();
      quiz.close();
      stopImport();
      resetSelection();
      get('page').hidden = true;
      if (!saving) article = null;
      returning = false;
      input.value = '';
      buttons = [];
      text.replaceChildren();
    },
    relabel() {
      guide.relabel();
      quiz.relabel();
      if (reading()) { markWords(); summary(); showCard(); }
      controls();
    },
  };
};
