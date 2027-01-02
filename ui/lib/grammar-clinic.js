'use strict';
window.GlanceGrammarClinic = function ({ $, elem, msg, show, back }) {
  const { limit, types, diagnose, correct } = window.GlanceDiagnosis;
  const { deal, answer } = window.GlanceClinicPractice;
  const { renderChoices } = window.GlanceQuizTools;
  const get = key => $('#clinic-' + key);
  const input = get('input');
  let session;
  const locked = () => !session || session.returning;

  function renderEditor() {
    const { text, findings, status } = session;
    const count = findings.length;
    get('report').hidden = !count;
    get('status').textContent = count ? msg('clinicCount', { count }) : status ? msg(status) : '';
    get('preview').textContent = count ? correct(text, findings) : '';
    const source = get('source');
    source.replaceChildren();
    let offset = 0;
    const rows = findings.map((item, i) => {
      const [title, why] = types[item.type];
      const row = elem('li');
      const mark = elem('mark', '', item.original);
      mark.title = msg(title);
      source.append(text.slice(offset, item.start), mark);
      offset = item.end;
      const change = elem('p', 'clinic-change', item.original + ' → ' + item.replacement);
      change.lang = 'en';
      const apply = elem('button', 'ghost clinic-apply', msg('clinicApply'));
      const practice = elem('button', 'ghost primary clinic-practice', msg('clinicPractice'));
      apply.disabled = practice.disabled = locked();
      const current = () => !locked() && !session.round && findings === session.findings && input.value === text;
      apply.onclick = () => {
        if (!current()) return;
        input.value = correct(text, [item]);
        check();
      };
      practice.onclick = () => {
        if (!current()) return;
        session.selected = i;
        session.round = deal(text, findings, item);
        render();
        get('choices').firstElementChild.focus();
      };
      row.append(elem('strong', '', msg(title)), change, elem('p', '', msg(why)), apply, practice);
      return row;
    });
    if (count) source.append(text.slice(offset));
    get('list').replaceChildren(...rows);
  }

  function renderDrill(round) {
    const { cards, index, hits } = round;
    const card = cards[index], total = cards.length;
    const done = card.pick !== null, last = index + 1 === total;
    get('topic').textContent = msg(types[card.type][0]);
    get('progress').textContent = done && last
      ? msg('grammarScore', { hits, total, pct: Math.round(hits * 100 / total) })
      : msg('grammarProgress', { number: index + 1, total, hits });
    get('prompt').textContent = done ? card.filled : card.prompt;
    renderChoices(get('choices'), elem, card, card.pick, pick => {
      if (locked() || session.round !== round || !answer(round, card, pick)) return;
      renderDrill(round);
      get(last ? 'return' : 'next').focus();
    }, locked());
    get('feedback').textContent = done ? msg(card.pick === card.expected ? 'grammarRight' : 'grammarWrong',
      { answer: card.choices[card.expected] }) : '';
    get('translation').textContent = done && card.line && msg(card.line) !== card.prompt ? msg(card.line) : '';
    get('why').textContent = done ? msg(card.why) : '';
    get('next').hidden = !done || last;
  }

  function render() {
    for (const id of ['back', 'input', 'check', 'all', 'next', 'return']) get(id).disabled = locked();
    get('error').textContent = session.failedBack ? msg('sentenceReturnFailed') : '';
    get('drill').hidden = !session.round;
    get('editor').hidden = !!session.round;
    if (session.round) renderDrill(session.round);
    else renderEditor();
  }

  function check() {
    if (locked() || session.round) return;
    const text = input.value;
    const invalid = !text.trim() ? 'clinicEmpty' : text.length > limit ? 'clinicLength' : null;
    session.text = text;
    session.status = invalid || 'clinicClear';
    session.findings = invalid ? [] : diagnose(text);
    renderEditor();
    if (invalid) input.focus();
    else (get('list').firstElementChild?.querySelector('.clinic-practice') || get('check')).focus();
  }

  $('#lex-clinic').onclick = () => {
    session = { text: '', findings: [], returning: false };
    input.value = '';
    show();
    render();
    input.focus();
  };
  input.oninput = () => {
    if (locked() || session.round) return;
    session.text = session.status = '';
    session.findings = [];
    renderEditor();
  };
  get('check').onclick = check;
  get('all').onclick = () => {
    if (locked() || session.round || !session.findings.length || session.text !== input.value) return;
    input.value = correct(session.text, session.findings);
    check();
  };
  get('next').onclick = () => {
    if (locked() || !session.round) return;
    const { cards, index } = session.round;
    if (cards[index].pick === null || index + 1 >= cards.length) return;
    session.round.index++;
    renderDrill(session.round);
    get('choices').firstElementChild.focus();
  };
  get('return').onclick = () => {
    if (locked() || !session.round) return;
    session.round = null;
    render();
    get('list').children[session.selected].querySelector('.clinic-practice').focus();
  };
  get('back').onclick = () => { if (!locked()) return back(); };
  return {
    relabel: render,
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
      input.value = '';
      for (const id of ['source', 'preview', 'list', 'prompt', 'choices', 'feedback', 'why', 'translation']) {
        get(id).replaceChildren();
      }
    },
  };
};
