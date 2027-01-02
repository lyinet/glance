// Session-only drills. Neither the source nor the answers enter the saved
// Grammar practice round. The first card tests the precise span selected.
(function (root) {
  'use strict';
  const { types, correct } = root.GlanceDiagnosis || require('./grammar-diagnosis.js');
  const { bank } = root.GlanceGrammar || require('./grammar.js');
  const { shuffle } = root.GlanceQuizTools || require('./quiz-tools.js');
  const messages = root.GlanceMessages || require('./messages.js');
  const named = (...keys) => bank.filter(q => keys.includes(q.line));
  const extra = (line, answer, ...others) => ({ line, choices: [answer, ...others], expected: 0 });
  const pools = {
    agreement: bank.filter(q => q.topic === 'grammarAgreement'),
    past: [...named('grammarMural'),
      extra('clinicFilm', 'saw', 'see', 'sees'),
      extra('clinicWalk', 'walked', 'walk', 'walks')],
    bare: [
      extra('clinicPiano', 'play', 'plays', 'played'),
      extra('clinicBus', 'catch', 'caught', 'catches'),
      extra('clinicPassport', 'bring', 'brings', 'brought')],
    perfect: [...named('grammarKeys'),
      extra('clinicNote', 'written', 'wrote', 'write'),
      extra('clinicMeal', 'eaten', 'ate', 'eat')],
    article: named('grammarHour', 'grammarUniversity', 'grammarEngineer').map(q =>
      ({ ...q, choices: q.choices.slice(0, 2) })),
    time: named('grammarNoon', 'grammarMonday', 'grammarApril'),
    phrase: [
      extra('clinicBirds', 'in', 'on', 'at'),
      extra('clinicHeight', 'of', 'from', 'about'),
      extra('clinicWeather', 'on', 'from', 'of')],
    plural: [
      extra('clinicPark', 'children', 'child', 'childs'),
      extra('clinicShelf', 'boxes', 'box', 'boxs'),
      extra('clinicCities', 'cities', 'city', 'citys')],
    comparison: [
      extra('clinicTower', 'taller', 'more taller', 'tall'),
      extra('clinicPath', 'shorter', 'more shorter', 'short'),
      extra('clinicFast', 'fastest', 'most fastest', 'faster')],
  };

  function deal(text, findings, item, random = Math.random) {
    if (!findings.includes(item)) throw new Error('Missing finding');
    const { type, original, replacement } = item;
    const [, explanation] = types[type];
    function question(prompt, solution, candidates, line = null, why = explanation, filled = null) {
      const choices = shuffle([...candidates], random);
      return { type, prompt, filled: filled ?? prompt.replace('___', solution),
        line, why, choices, expected: choices.indexOf(solution), pick: null };
    }
    const first = question(correct(text, findings, item), replacement, [original, replacement],
      null, explanation, correct(text, findings));
    const pool = pools[type].filter(q => messages[q.line][0] !== first.prompt.trim());
    const follow = shuffle(pool, random).slice(0, 2).map(q =>
      question(messages[q.line][0], q.choices[q.expected], q.choices, q.line, q.why));
    return { cards: [first, ...follow], index: 0, hits: 0 };
  }

  function answer(round, card, pick) {
    if (round.cards[round.index] !== card || card.pick !== null ||
        !Number.isInteger(pick) || pick < 0 || pick >= card.choices.length) return false;
    card.pick = pick;
    if (pick === card.expected) round.hits++;
    return true;
  }

  const api = { pools, deal, answer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceClinicPractice = api;
})(globalThis);
