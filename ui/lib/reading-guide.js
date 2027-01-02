'use strict';

window.GlanceReadingGuide = function ({ $, elem, msg, invoke, resume, save, controls }) {
  const { plan } = window.GlanceParagraphAnalysis;
  const get = id => $('#guide-' + id);
  const sections = 5, pageSize = 8;
  let session;
  const slice = (items, page, size) => items.slice(page * size, (page + 1) * size);
  const shown = () => slice(session.data.words, session.page, pageSize);

  function pages(group, previous, next, counter, page, total, size) {
    const count = Math.ceil(total / size);
    get(group).hidden = count < 2;
    get(previous).disabled = session.busy || page === 0;
    get(next).disabled = session.busy || page + 1 >= count;
    get(counter).textContent = count ? msg('readerProgress', { page: page + 1, pages: count }) : '';
  }

  function paragraph(row) {
    const item = elem('li'), button = elem('button', 'guide-paragraph ' + row.level);
    const owner = session;
    button.disabled = session.busy;
    button.onclick = () => { if (session === owner && !owner.busy) resume(row.first); };
    const density = msg('articleDensity', row);
    const meter = elem('progress');
    meter.max = 100;
    meter.value = row.density;
    meter.setAttribute('aria-label', density);
    button.append(elem('strong', '', msg('guideParagraph', { ...row, level: msg(row.level) })),
      elem('span', '', row.excerpt), meter,
      elem('small', '', density + ' · ' + msg('articleCoverage', row)),
      elem('small', '', msg('guideOccurrences', row.stats)));
    if (row.words.length) button.append(elem('small', '', row.words.slice(0, 5).join(' · ')));
    item.append(button);
    return item;
  }

  function renderParagraphs() {
    const { data, view, busy } = session;
    if (!data.hard && view === 'hard') session.view = 'order';
    for (const option of ['order', 'original', 'hard']) {
      get(option).disabled = busy || (option === 'hard' && !data.hard);
      get(option).setAttribute('aria-pressed', String(option === session.view));
    }
    const list = session.view === 'order' ? data.order :
      session.view === 'hard' ? data.paragraphs.filter(row => row.challenging) : data.paragraphs;
    const page = session.section = Math.min(session.section, Math.ceil(list.length / sections) - 1);
    get('paragraphs').replaceChildren(...slice(list, page, sections).map(paragraph));
    pages('sections', 'prev', 'next', 'page', page, list.length, sections);
  }

  function wordRow(term) {
    const { word, index } = term, owner = session;
    const line = elem('li'), link = elem('button', 'guide-term');
    const meaning = elem('span'), add = elem('button', 'pill', msg('readerAdd'));
    link.disabled = add.disabled = owner.busy;
    link.append(elem('strong', '', word), meaning, elem('small', '', msg('guideWord', term)));
    link.onclick = () => { if (session === owner && !owner.busy) resume(index); };
    add.setAttribute('aria-label', msg('guideAddWord', { word }));
    add.setAttribute('aria-describedby', 'guide-privacy');
    add.onclick = () => { if (session === owner) return collect([term]); };
    line.append(link, add);
    const failed = owner.failures.get(word);
    const definition = owner.definitions.get(word);
    meaning.textContent = definition ? window.GlanceQuizTools.gloss(definition, word) : '';
    if (failed && !definition) {
      const field = elem('input');
      field.type = 'text';
      field.maxLength = 500;
      field.placeholder = msg('readerManual');
      field.setAttribute('aria-label', msg('articleMeaning', { word }));
      field.disabled = owner.busy;
      field.value = failed.manual;
      field.oninput = () => { failed.manual = field.value; };
      line.append(field);
    }
    if (failed?.write) line.append(elem('small', '', msg('readerSaveFailed')));
    owner.slots.set(word, meaning);
    return line;
  }

  // Populate visible hints only from the local pack. Never replace a manual draft
  // or rebuild the controls when an asynchronous dictionary read finishes.
  async function hints(owner) {
    owner.pendingHints = null;
    const words = [...owner.slots.keys()].filter(w => !owner.definitions.has(w) && !owner.failures.has(w));
    if (!words.length) return;
    const request = owner.pendingHints = invoke('reading_quiz_glosses', { words }).catch(() => []);
    const pairs = await request;
    if (session !== owner || request !== owner.pendingHints) return;
    owner.pendingHints = null;
    if (!Array.isArray(pairs)) return;
    for (const pair of pairs) {
      if (!Array.isArray(pair)) continue;
      const [word, text] = pair;
      if (!words.includes(word) || typeof text !== 'string' || !text.trim()) continue;
      owner.definitions.set(word, text.trim());
      owner.slots.get(word).textContent = window.GlanceQuizTools.gloss(text, word);
    }
  }

  function renderWords() {
    const owner = session, count = owner.data.words.length;
    owner.page = Math.min(owner.page, Math.max(0, Math.ceil(count / pageSize) - 1));
    owner.slots = new Map();
    get('prep').hidden = !count;
    get('heading').textContent = count ? msg('guidePrep', { count }) : msg('articleCovered');
    const terms = shown();
    get('words').replaceChildren(...terms.map(wordRow));
    pages('pages', 'earlier', 'later', 'position', owner.page, count, pageSize);
    get('add').textContent = msg('guideAdd', { count: terms.length });
    get('add').disabled = owner.busy || !count;
    if (!owner.busy) return hints(owner);
  }

  function render() {
    const { data, busy, receipt } = session;
    get('return').disabled = busy;
    get('summary').textContent = msg('guideSummary', {
      count: data.paragraphs.length, hard: data.hard, fresh: data.words.length,
    });
    renderParagraphs();
    if (!busy) {
      const status = [];
      if (receipt?.added) status.push(msg('articleSaved', receipt));
      if (receipt?.skipped) status.push(msg('articleSkipped', receipt));
      if (session.failures.size) status.push(msg('articleRetry', { count: session.failures.size }));
      get('status').textContent = status.join(' ');
    }
    return renderWords();
  }

  async function collect(batch) {
    const owner = session;
    if (!owner || owner.busy || !batch.length || batch.some(term => !shown().includes(term))) return;
    owner.busy = true;
    controls();
    render();
    // The busy render replaces the DOM nodes but keeps the same visible terms.
    // Finish the local lookup before considering a service request.
    if (owner.pendingHints) await owner.pendingHints;
    if (session !== owner) return;
    const receipt = { added: 0, skipped: 0 };
    for (const [i, term] of batch.entries()) {
      const { token, word } = term;
      if (session !== owner) return;
      if (token.form.state !== 'fresh') continue; // Covered by an earlier save in this batch.
      get('status').textContent = msg('articleSaving', { word, index: i + 1, total: batch.length });
      const draft = owner.failures.get(word) || { manual: '' };
      draft.write = false;
      try {
        let definition = draft.manual.trim() || owner.definitions.get(word);
        if (!definition) {
          const result = await invoke('reading_lookup', { word });
          if (session !== owner) return;
          if (typeof result !== 'string' || !result.trim()) throw 'readerLookupFailed';
          definition = result.trim();
          owner.definitions.set(word, definition);
        }
        // Keep manual text in the editable draft until the write is confirmed.
        draft.write = true;
        const added = await save(token, definition);
        if (added) receipt.added++;
        else receipt.skipped++;
        owner.failures.delete(word);
      } catch {
        owner.failures.set(word, draft);
      }
    }
    if (session !== owner) return;
    owner.data = plan(owner.article);
    owner.receipt = receipt;
    const remaining = new Set(owner.data.words.map(term => term.word));
    for (const word of owner.failures.keys()) if (!remaining.has(word)) owner.failures.delete(word);
    const first = owner.data.words.findIndex(term => owner.failures.has(term.word));
    if (first >= 0) owner.page = Math.floor(first / pageSize);
    owner.busy = false;
    controls();
    render();
    get('status').focus();
  }

  for (const view of ['order', 'original', 'hard']) get(view).onclick = () => {
    if (!session || session.busy || get(view).disabled) return;
    session.view = view;
    session.section = 0;
    renderParagraphs();
  };
  for (const [key, change] of [['prev', -1], ['next', 1], ['earlier', -1], ['later', 1]]) {
    get(key).onclick = () => {
      if (!session || session.busy || get(key).disabled) return;
      if (key === 'prev' || key === 'next') {
        session.section += change;
        renderParagraphs();
      } else {
        session.page += change;
        return renderWords();
      }
    };
  }
  get('add').onclick = () => { if (session) return collect(shown()); };
  get('return').onclick = () => { if (session && !session.busy) resume(); };
  return {
    get active() { return !!session; },
    get busy() { return !!session?.busy; },
    open(article) {
      session = { article, data: plan(article), view: 'order', page: 0, section: 0, busy: false,
        definitions: new Map(article.meanings), failures: new Map() };
      get('panel').hidden = false;
      const ready = render();
      get('summary').focus();
      return ready;
    },
    close() {
      session = null;
      get('panel').hidden = true;
      get('words').replaceChildren();
      get('paragraphs').replaceChildren();
      get('status').textContent = '';
    },
    relabel() { if (session) render(); },
  };
};
