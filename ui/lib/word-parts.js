'use strict';

window.GlanceWordParts = function ({ mistakes, $, elem, msg, invoke, show, back, refresh }) {
  // IDs are the actual substrings on the cards. Hyphens distinguish the two affix positions.
  const lessons = {
    'port': () => [msg('partPort'), msg('partPortExample')],
    'spect': () => [msg('partSpect'), msg('partSpectExample')],
    'dict': () => [msg('partDict'), msg('partDictExample')],
    'scrib': () => [msg('partScrib'), msg('partScribExample')],
    'script': () => [msg('partScript'), msg('partScriptExample')],
    'tract': () => [msg('partTract'), msg('partTractExample')],
    'struct': () => [msg('partStruct'), msg('partStructExample')],
    'form': () => [msg('partForm'), msg('partFormExample')],
    'graph': () => [msg('partGraph'), msg('partGraphExample')],
    'phon': () => [msg('partPhon'), msg('partPhonExample')],
    'bio': () => [msg('partBio'), msg('partBioExample')],
    'ject': () => [msg('partJect'), msg('partJectExample')],
    'vis': () => [msg('partVis'), msg('partVisExample')],
    'aud': () => [msg('partAud'), msg('partAudExample')],
    'cred': () => [msg('partCred'), msg('partCredExample')],
    'un-': () => [msg('partUn'), msg('partUnExample')],
    're-': () => [msg('partRe'), msg('partReExample')],
    'dis-': () => [msg('partDis'), msg('partDisExample')],
    'mis-': () => [msg('partMis'), msg('partMisExample')],
    'pre-': () => [msg('partPre'), msg('partPreExample')],
    'over-': () => [msg('partOver'), msg('partOverExample')],
    'under-': () => [msg('partUnder'), msg('partUnderExample')],
    'inter-': () => [msg('partInter'), msg('partInterExample')],
    'non-': () => [msg('partNon'), msg('partNonExample')],
    'tele-': () => [msg('partTele'), msg('partTeleExample')],
    'anti-': () => [msg('partAnti'), msg('partAntiExample')],
    '-ness': () => [msg('partNess'), msg('partNessExample')],
    '-less': () => [msg('partLess'), msg('partLessExample')],
    '-ful': () => [msg('partFul'), msg('partFulExample')],
    '-ment': () => [msg('partMent'), msg('partMentExample')],
    '-able': () => [msg('partAble'), msg('partAbleExample')],
    '-tion': () => [msg('partTion'), msg('partTionExample')],
    '-er': () => [msg('partEr'), msg('partErExample')],
    '-ist': () => [msg('partIst'), msg('partIstExample')],
    '-ous': () => [msg('partOus'), msg('partOusExample')],
    '-ly': () => [msg('partLy'), msg('partLyExample')],
  };

  const view = $('#view-parts'), exit = $('#parts-back'), reload = $('#parts-refresh');
  const status = $('#parts-status'), index = $('#parts-overview'), groups = $('#parts-groups');
  const detail = $('#parts-detail'), list = $('#parts-list'), start = $('#parts-start');
  const panel = $('#parts-round'), term = $('#parts-word'), answer = $('#parts-answer');
  const reveal = $('#parts-reveal'), skip = $('#parts-skip'), good = $('#parts-good'), again = $('#parts-again');
  const advance = $('#parts-advance'), undo = $('#parts-undo');
  const pageSize = 12;
  let generation = 0, part = '', data = null, page = 0, round = null, score = null;
  let saving = false, returning = false, blocked = false, failure = '';

  function validOverview(result) {
    const counts = c => Number.isSafeInteger(c?.total) && Number.isSafeInteger(c.mastered) &&
      c.mastered >= 0 && c.mastered <= c.total;
    if (!counts(result?.matched) || !result.groups || typeof result.groups !== 'object' || Array.isArray(result.groups)) return false;
    const rows = Object.entries(result.groups);
    const { total, mastered } = result.matched;
    return rows.every(([id, c]) => Object.hasOwn(lessons, id) && counts(c) && c.total > 0 &&
      c.mastered <= mastered && c.total - c.mastered <= total - mastered) &&
      rows.reduce((sum, [, c]) => sum + c.total, 0) >= total &&
      rows.reduce((sum, [, c]) => sum + c.mastered, 0) >= mastered;
  }

  function validDetail(result) {
    if (result?.part !== part || !Array.isArray(result.cards) || !result.cards.length ||
        !Array.isArray(result.practice) || result.practice.length > 30) return false;
    const seen = new Set(), segment = part.replace('-', '');
    return result.cards.every(c => {
      if (typeof c?.word !== 'string' || !/^[a-z]+$/i.test(c.word)) return false;
      const word = c.word.toLowerCase();
      if (seen.has(word) || !word.includes(segment)) return false;
      if (part.endsWith('-') && !word.startsWith(segment)) return false;
      if (part.startsWith('-') && !word.endsWith(segment) && !word.endsWith(segment + 's')) return false;
      seen.add(word);
      return typeof c.meaning === 'string' && (c.example === null || typeof c.example === 'string') &&
        [c.stage, c.reviews].every(n => Number.isSafeInteger(n) && n >= 0) &&
        [c.added, c.due].every(t => typeof t === 'string' && /^\d+$/.test(t));
    }) && result.practice.every((n, i, ids) => Number.isSafeInteger(n) &&
      n > (i ? ids[i - 1] : -1) && result.cards[n]?.stage < 8);
  }

  function countLabel({ mastered, total }) {
    return msg('partsCount', { mastered, total, percent: Math.floor(100 * mastered / total) });
  }

  function showGroups() {
    const { matched } = data;
    $('#parts-summary').textContent = matched.total ? countLabel(matched) : msg('partsEmpty');
    $('#parts-guide').hidden = !matched.total;
    groups.replaceChildren();
    const ids = Object.keys(data.groups).sort((a, b) => data.groups[b].total - data.groups[a].total || a.localeCompare(b));
    for (const [heading, matches] of [
      [msg('partsRoots'), id => !id.includes('-')],
      [msg('partsPrefixes'), id => id.endsWith('-')],
      [msg('partsSuffixes'), id => id.startsWith('-')],
    ]) {
      const grid = elem('div', 'part-grid');
      for (const id of ids.filter(matches)) {
        const counts = data.groups[id], button = elem('button', 'part-group');
        button.dataset.part = id;
        const bar = elem('progress');
        bar.max = counts.total;
        bar.value = counts.mastered;
        bar.setAttribute('aria-hidden', 'true');
        button.append(elem('b', '', id), elem('span', '', lessons[id]()[0]), elem('small', '', countLabel(counts)), bar);
        button.onclick = () => load(id);
        grid.append(button);
      }
      if (grid.children.length) groups.append(elem('h3', '', heading), grid);
    }
  }

  function markWord(node, word) {
    const segment = part.replace('-', '');
    const at = part.startsWith('-') ? word.toLowerCase().lastIndexOf(segment) : word.toLowerCase().indexOf(segment);
    const end = at + segment.length;
    node.replaceChildren(word.slice(0, at), elem('mark', '', word.slice(at, end)), word.slice(end));
  }

  function explain(node, card) {
    const meaning = elem('p', '', card.meaning || msg('partsNoMeaning'));
    meaning.dir = 'auto';
    node.append(meaning);
    if (card.example) {
      const example = elem('p', 'part-example', card.example);
      example.dir = 'auto';
      node.append(example);
    }
  }

  function showPage() {
    const pages = Math.ceil(data.cards.length / pageSize);
    $('#parts-pages').hidden = pages <= 1;
    $('#parts-page').textContent = (page + 1) + ' / ' + pages;
    $('#parts-prev').disabled = returning || page === 0;
    $('#parts-next').disabled = returning || page + 1 === pages;
    const rows = data.cards.slice(page * pageSize, (page + 1) * pageSize).map(card => {
      const entry = elem('article', 'part-entry'), line = elem('div'), word = elem('strong');
      markWord(word, card.word);
      const progress = card.stage >= 8 ? msg('mastered') : msg('stage', { stage: card.stage });
      line.append(word, elem('small', '', progress));
      entry.append(line);
      explain(entry, card);
      return entry;
    });
    list.replaceChildren(...rows);
  }

  function showDetail() {
    const [hint, example] = lessons[part]();
    const total = data.cards.length, mastered = data.cards.filter(c => c.stage >= 8).length;
    $('#parts-heading').textContent = part + ' · ' + hint;
    $('#parts-model').textContent = msg('partsModel', { example });
    $('#parts-count').textContent = countLabel({ total, mastered });
    const count = data.practice.length;
    start.disabled = returning || !count;
    $('#parts-availability').textContent = count ? msg('partsAvailable', { count })
      : msg(mastered === total ? 'partsAllMastered' : 'planNoneLeft');
    showPage();
  }

  function current() {
    return data.cards[data.practice[round.index]];
  }

  function showCard() {
    const card = current();
    $('#parts-progress').textContent = part + ' · ' + (round.index + 1) + ' / ' + data.practice.length;
    markWord(term, card.word);
    $('#parts-prompt').hidden = round.revealed;
    answer.hidden = !round.revealed;
    answer.replaceChildren();
    if (round.revealed) {
      const [hint, example] = lessons[part]();
      answer.append(elem('strong', '', part + ' · ' + hint));
      explain(answer, card);
      if (!card.example) answer.append(elem('p', 'part-example', msg('partsModel', { example })));
    }
    reveal.hidden = skip.hidden = round.revealed;
    again.hidden = good.hidden = !round.revealed || !!round.receipt;
    advance.hidden = undo.hidden = !round.receipt;
    advance.textContent = msg(round.index + 1 === data.practice.length ? 'practiceFinish' : 'practiceNext');
    for (const control of [reveal, skip, again, good, advance, undo]) control.disabled = saving || returning || blocked;
  }

  function render() {
    exit.disabled = saving || returning;
    reload.hidden = !!round && !blocked;
    reload.disabled = saving || returning || (!data && !failure);
    status.classList.toggle('error', !!failure);
    if (failure) status.textContent = msg(failure);
    else if (!data) status.textContent = msg('partsLoading');
    else if (score && (!round || round.receipt)) status.textContent = msg('partsScore', score);
    else status.textContent = '';
    index.hidden = !data || !!part;
    detail.hidden = !data || !part || !!round;
    panel.hidden = !round;
    if (!index.hidden) showGroups();
    if (!detail.hidden) showDetail();
    if (round) showCard();
  }

  function clear() {
    ++generation;
    part = failure = '';
    round = data = score = null;
    page = 0;
    saving = returning = blocked = false;
    groups.replaceChildren();
    list.replaceChildren();
    term.replaceChildren();
    answer.replaceChildren();
    status.textContent = '';
  }

  async function load(id, summary = null) {
    if (saving || returning) return;
    const previous = part;
    clear();
    const request = generation;
    part = id;
    score = summary;
    render();
    view.scrollTop = 0;
    exit.focus();
    try {
      const result = await (id ? invoke('word_part_detail', { part: id }) : invoke('word_parts'));
      if (request !== generation) return;
      if (id ? validDetail(result) : validOverview(result)) data = result;
      else failure = 'partsLoadFailed';
    } catch (err) {
      if (request !== generation) return;
      failure = err === 'partsChanged' ? err : 'partsLoadFailed';
    }
    if (returning) return;
    render();
    const buttons = Array.from(groups.querySelectorAll('.part-group'));
    const group = buttons.find(b => b.dataset.part === previous) || buttons[0];
    (failure ? reload : id ? $('#parts-heading') : group || reload).focus();
  }

  function goBack() {
    if (saving || returning) return;
    if (round) return load(part);
    if (part) return load('');
    return back();
  }

  function step(skipping) {
    if (!round || saving || returning || blocked || (skipping ? round.revealed : !round.receipt)) return;
    if (skipping) score.skipped++;
    if (++round.index === data.practice.length) return load(part, score);
    round.revealed = false;
    round.receipt = null;
    failure = '';
    render();
    view.scrollTop = 0;
    reveal.focus();
  }

  async function rate(remembered) {
    const undoing = remembered === undefined;
    if (!round?.revealed || saving || returning || blocked || undoing !== !!round.receipt) return;
    const request = generation, card = current();
    saving = true;
    failure = '';
    render();
    try {
      const result = undoing
        ? await invoke('echo_undo_grade', { word: card.word, undoId: round.receipt.id })
        : await invoke('grade_word_part', { part, card, remembered });
      refresh();
      if (request !== generation) return;
      if (undoing) {
        if (!Number.isSafeInteger(result?.today_reviewed)) throw 'reviewUndoStale';
        mistakes.undo(round.receipt.mistake);
        score[round.receipt.bucket]--;
        round.receipt = null;
      } else {
        if (typeof result?.undo_id !== 'string' || !result.undo_id) throw 'partsChanged';
        const bucket = remembered ? 'good' : 'again';
        round.receipt = { id: result.undo_id, bucket, mistake: mistakes.answer(card.word, remembered) };
        score[bucket]++;
      }
    } catch (err) {
      if (request !== generation) return;
      blocked = ['partsChanged', 'reviewUndoStale', 'planNewReached', 'planReviewReached'].includes(err);
      failure = blocked ? err : undoing ? 'reviewUndoFailed' : 'reviewSaveFailed';
    }
    saving = false;
    render();
    (blocked ? reload : round.receipt ? failure ? undo : advance : remembered === false ? again : good).focus();
  }

  $('#lex-parts').onclick = () => { show(); return load(''); };
  exit.onclick = goBack;
  reload.onclick = () => { if (!reload.hidden && !reload.disabled) return load(part, round ? null : score); };
  for (const [button, delta] of [[$('#parts-prev'), -1], [$('#parts-next'), 1]]) {
    button.onclick = () => {
      if (!data || detail.hidden || button.disabled) return;
      page += delta;
      showPage();
      $('#parts-heading').focus();
    };
  }
  start.onclick = () => {
    if (!data || detail.hidden || start.disabled) return;
    round = { index: 0, revealed: false, receipt: null };
    score = { good: 0, again: 0, skipped: 0 };
    failure = '';
    list.replaceChildren();
    render();
    view.scrollTop = 0;
    reveal.focus();
  };
  reveal.onclick = () => {
    if (!round || round.revealed || reveal.disabled) return;
    round.revealed = true;
    render();
    term.focus();
  };
  good.onclick = () => rate(true);
  again.onclick = () => rate(false);
  undo.onclick = () => rate();
  skip.onclick = () => step(true);
  advance.onclick = () => step(false);

  return {
    back: goBack, leave: clear, relabel: render,
    beginReturn() {
      if (saving || returning) return false;
      returning = true;
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      failure = 'sentenceReturnFailed';
      render();
      exit.focus();
    },
  };
};
