// Shared presentation and dictionary parsing for local multiple-choice quizzes.
(function (root) {
  'use strict';
  const fold = value => value.trim().replace(/\s+/g, ' ').toLowerCase();

  function shuffle(list, random = Math.random) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  function gloss(definition, word) {
    const lines = definition.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length > 1 && fold(lines[0]).startsWith(word)) lines.shift();
    const meaning = (lines[0] || '').replace(/^(?:【语境】|【語境】|\[语境\]|[a-z/]{1,6}\. )[:： ]*/i, '').trim();
    return !meaning || fold(meaning) === word || meaning.length > 500 ? '' : meaning;
  }

  function renderChoices(container, elem, { choices, expected }, choice, choose, locked = false) {
    container.replaceChildren();
    choices.forEach((value, i) => {
      const button = elem('button', 'ghost', value);
      button.dir = 'auto';
      button.disabled = locked || choice !== null;
      if (choice !== null && i === expected) button.classList.add('correct');
      else if (i === choice) button.classList.add('missed');
      button.onclick = () => choose(i);
      container.append(button);
    });
  }

  const api = { fold, shuffle, gloss, renderChoices };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceQuizTools = api;
})(globalThis);
