'use strict';

// Only a successful native rating changes the score. A skipped prompt has no
// side effects, and undo is available until the user leaves the graded prompt.
window.GlanceSentencePractice = function ({ mistakes, $, elem, msg, invoke, show, back, queue, refresh }) {
  const card = $('#sentence-card'), prompt = $('#sentence-prompt'), input = $('#sentence-input');
  const check = $('#sentence-check'), skip = $('#sentence-skip'), next = $('#sentence-next');
  const undo = $('#sentence-undo'), done = $('#sentence-done'), status = $('#sentence-status');
  const exit = $('#sentence-back'), reload = $('#sentence-reload'), today = $('#sentence-queue');
  let session = 0, batch = null, index = 0, receipt = null;
  let correct = 0, skipped = 0, missed = [];
  let saving = false, returning = false, failure = '', blocked = false;

  function validBatch(data) {
    const rows = data?.questions;
    if (!Array.isArray(rows) || !Number.isSafeInteger(data.matched) || rows.length > Math.min(30, data.matched)) return false;
    const seen = new Set();
    return rows.every(row => {
      const c = row?.check, parts = row?.fragments;
      if (!c || typeof c.word !== 'string' || !c.word.trim() || seen.has(c.word)) return false;
      seen.add(c.word);
      return typeof c.sentence === 'string' && c.sentence.trim() && Number.isSafeInteger(c.reviews) && c.reviews >= 0 &&
        [c.added, c.due].every(t => typeof t === 'string' && /^\d+$/.test(t)) &&
        Array.isArray(parts) && parts.length >= 2 && parts.every(s => typeof s === 'string') &&
        parts.some(s => s.trim());
    });
  }

  function renderPrompt({ check, fragments }) {
    const nodes = [];
    let offset = 0;
    for (const [i, part] of fragments.entries()) {
      if (i) {
        let answer = receipt?.expected;
        // The receipt names the first occurrence. Later blanks may differ in
        // case, apostrophes or spacing even though they accept the same input.
        if (receipt && i > 1) {
          const match = window.GlanceHelpers.cloze(check.sentence.slice(offset), answer);
          if (!match || match[0]) {
            prompt.textContent = check.sentence;
            return;
          }
          answer = match[1];
        }
        nodes.push(elem('span', receipt ? 'blank filled' : 'blank', answer ?? msg('sentenceGap')));
        offset += answer?.length ?? 0;
      }
      nodes.push(elem('span', '', part));
      offset += part.length;
    }
    prompt.replaceChildren(...nodes);
  }

  function render() {
    const rows = batch?.questions ?? [], question = rows[index];
    const finished = rows.length > 0 && !question;
    const busy = saving || returning;
    exit.disabled = busy;
    card.hidden = !question;
    done.hidden = !finished;
    reload.hidden = !blocked && !finished && !(batch && !rows.length);
    reload.disabled = today.disabled = busy;
    today.hidden = !finished || !missed.length;
    $('#sentence-progress').textContent = question ? (index + 1) + ' / ' + rows.length : '';
    input.readOnly = busy || blocked || !!receipt;
    check.hidden = skip.hidden = !!receipt;
    check.disabled = skip.disabled = busy || blocked;
    next.hidden = undo.hidden = !receipt;
    next.disabled = undo.disabled = busy || blocked;
    next.textContent = msg(index + 1 === rows.length ? 'practiceFinish' : 'practiceNext');
    if (question) renderPrompt(question);
    else prompt.replaceChildren();
    if (finished) {
      $('#sentence-score').textContent = msg('sentenceScore', {
        correct, graded: correct + missed.length, wrong: missed.length, skipped,
      });
      $('#sentence-misses').textContent = missed.length ? msg('sentenceMisses', { words: missed.join(' · ') }) : '';
    }
    status.classList.toggle('error', !!failure || receipt?.correct === false);
    status.classList.toggle('correct', !failure && receipt?.correct === true);
    if (failure) status.textContent = msg(failure);
    else if (!batch) status.textContent = msg('sentenceLoading');
    else if (!rows.length) status.textContent = msg(batch.matched ? 'planNoneLeft' : 'sentenceEmpty');
    else if (receipt) status.textContent = receipt.correct
      ? msg('sentenceCorrect', { answer: receipt.expected })
      : msg('sentenceWrong', { answer: receipt.expected, word: question.check.word });
    else status.textContent = '';
  }

  function leave() {
    ++session;
    batch = receipt = null;
    index = correct = skipped = 0;
    missed = [];
    saving = returning = blocked = false;
    failure = input.value = status.textContent = '';
    prompt.replaceChildren();
    $('#sentence-score').textContent = $('#sentence-misses').textContent = '';
  }

  async function open() {
    if (saving || returning) return;
    leave();
    const id = session;
    show();
    render();
    exit.focus();
    const result = await invoke('sentence_round').catch(() => null);
    if (id !== session) return;
    if (validBatch(result)) batch = result;
    else {
      failure = 'reviewLoadFailed';
      blocked = true;
    }
    render();
    if (!returning) (batch?.questions.length ? input : reload).focus();
  }

  function advance(skipping) {
    if (saving || returning || blocked || !batch?.questions[index] || skipping === !!receipt) return;
    if (skipping) skipped++;
    index++;
    receipt = null;
    failure = input.value = '';
    render();
    (done.hidden ? input : done).focus();
  }

  async function submit(undoing) {
    const question = batch?.questions[index];
    if (saving || returning || blocked || !question || undoing !== !!receipt) return;
    const answer = input.value.trim();
    if (!undoing && !answer) {
      failure = 'sentenceBlank';
      render();
      return input.focus();
    }
    const id = session, { word } = question.check;
    saving = true;
    failure = '';
    render();
    try {
      const result = undoing
        ? await invoke('echo_undo_grade', { word, undoId: receipt.stats.undo_id })
        : await invoke('answer_sentence', { check: question.check, answer });
      refresh();
      if (id !== session) return;
      if (undoing) {
        if (!Number.isSafeInteger(result?.today_reviewed)) throw 'reviewUndoStale';
        mistakes.undo(receipt.mistake);
        if (receipt.correct) correct--;
        else missed.pop();
        receipt = null;
        input.value = '';
      } else {
        if (typeof result?.correct !== 'boolean' || typeof result.expected !== 'string' || !result.expected.trim() ||
            typeof result.stats?.undo_id !== 'string' || !result.stats.undo_id) throw 'sentenceChanged';
        receipt = { ...result, mistake: mistakes.answer(word, result.correct) };
        if (receipt.correct) correct++;
        else missed.push(word);
      }
    } catch (err) {
      if (id !== session) return;
      blocked = ['sentenceChanged', 'planNewReached', 'planReviewReached', 'reviewUndoStale'].includes(err);
      failure = blocked || err === 'sentenceBlank' ? err : undoing ? 'reviewUndoFailed' : 'sentenceSaveFailed';
    }
    saving = false;
    render();
    (blocked ? reload : !receipt ? input : failure ? undo : next).focus();
  }

  $('#lex-sentence').onclick = open;
  check.onclick = () => submit(false);
  undo.onclick = () => submit(true);
  next.onclick = () => advance(false);
  skip.onclick = () => advance(true);
  reload.onclick = () => { if (!reload.hidden) return open(); };
  today.onclick = () => { if (!today.hidden && !today.disabled) return queue(); };
  exit.onclick = () => { if (!exit.disabled) return back(); };
  input.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) return submit(false);
  };
  input.oninput = () => {
    if (!blocked && failure) { failure = ''; render(); }
  };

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
      failure = 'sentenceReturnFailed';
      render();
      exit.focus();
    },
  };
};
