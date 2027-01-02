// The sentence key is also the stable question ID in saved rounds.
(function (root) {
  'use strict';
  const { fold, shuffle } = root.GlanceQuizTools || require('./quiz-tools.js');
  const topics = ['grammarTenses', 'grammarPrepositions', 'grammarArticles', 'grammarAgreement'];
  const bank = [
    { topic: topics[0], line: 'grammarMural', why: 'grammarMuralWhy', verb: 'paint',
      choices: ['paints', 'painted', 'will paint'], expected: 1 },
    { topic: topics[0], line: 'grammarKite', why: 'grammarKiteWhy', verb: 'fly',
      choices: ['are flying', 'flew', 'flies'], expected: 0 },
    { topic: topics[0], line: 'grammarKeys', why: 'grammarKeysWhy', verb: 'find',
      choices: ['find', 'finding', 'found'], expected: 2 },
    { topic: topics[0], line: 'grammarBread', why: 'grammarBreadWhy', verb: 'bake',
      choices: ['bakes', 'was baking', 'is baking'], expected: 1 },
    { topic: topics[0], line: 'grammarFerry', why: 'grammarFerryWhy', verb: 'leave',
      choices: ['has left', 'will leave', 'had left'], expected: 2 },
    { topic: topics[0], line: 'grammarRain', why: 'grammarRainWhy', verb: 'stop',
      choices: ['stops', 'will stop', 'stopped'], expected: 0 },

    { topic: topics[1], line: 'grammarNoon', why: 'grammarNoonWhy', timePoint: true,
      choices: ['at', 'in', 'on'], expected: 0 },
    { topic: topics[1], line: 'grammarMonday', why: 'grammarMondayWhy', timePoint: true,
      choices: ['at', 'in', 'on'], expected: 2 },
    { topic: topics[1], line: 'grammarApril', why: 'grammarAprilWhy', timePoint: true,
      choices: ['on', 'in', 'at'], expected: 1 },
    { topic: topics[1], line: 'grammarChess', why: 'grammarChessWhy',
      choices: ['since', 'for', 'during'], expected: 0 },
    { topic: topics[1], line: 'grammarConcert', why: 'grammarConcertWhy',
      choices: ['since', 'at', 'for'], expected: 2 },
    { topic: topics[1], line: 'grammarStars', why: 'grammarStarsWhy',
      choices: ['on', 'in', 'at'], expected: 1 },

    { topic: topics[2], line: 'grammarHour', why: 'grammarHourWhy',
      choices: ['a', 'an', 'the'], expected: 1 },
    { topic: topics[2], line: 'grammarUniversity', why: 'grammarUniversityWhy',
      choices: ['a', 'an', 'the'], expected: 0 },
    { topic: topics[2], line: 'grammarBox', why: 'grammarBoxWhy',
      choices: ['a', 'an', 'the'], expected: 2 },
    { topic: topics[2], line: 'grammarPath', why: 'grammarPathWhy',
      choices: ['a', 'an', 'the'], expected: 2 },
    { topic: topics[2], line: 'grammarEngineer', why: 'grammarEngineerWhy',
      choices: ['a', 'an', 'the'], expected: 1 },
    { topic: topics[2], line: 'grammarTwice', why: 'grammarTwiceWhy',
      choices: ['a', 'an', 'the'], expected: 0 },

    { topic: topics[3], line: 'grammarBasket', why: 'grammarBasketWhy', verb: 'be',
      choices: ['are', 'am', 'is'], expected: 2 },
    { topic: topics[3], line: 'grammarTickets', why: 'grammarTicketsWhy', verb: 'have',
      choices: ['has', 'have', 'having'], expected: 0 },
    { topic: topics[3], line: 'grammarDuet', why: 'grammarDuetWhy', verb: 'sing',
      choices: ['sings', 'sing', 'singing'], expected: 1 },
    { topic: topics[3], line: 'grammarLights', why: 'grammarLightsWhy', verb: 'be',
      choices: ['is', 'am', 'are'], expected: 2 },
    { topic: topics[3], line: 'grammarNews', why: 'grammarNewsWhy', verb: 'travel',
      choices: ['travels', 'travel', 'traveling'], expected: 0 },
    { topic: topics[3], line: 'grammarCoach', why: 'grammarCoachWhy', verb: 'check',
      choices: ['check', 'checks', 'checking'], expected: 1 },
  ];
  const byId = new Map(bank.map(q => [q.line, q]));
  const size = 8, historyLimit = 20;
  const weakTopics = stats => topics.filter(topic => {
    const { hits, total } = stats[topic];
    return total > 0 && hits / total < 0.8;
  });

  // Freeze the topic selection at the start of a round. Deal one question
  // per topic per pass, without repeating sentences within the round.
  function deal(stats, weak, random = Math.random) {
    const selected = weak ? weakTopics(stats) : topics;
    if (!selected.length) return null;
    const pools = selected.map(topic => shuffle(bank.filter(q => q.topic === topic), random));
    const ids = [];
    while (ids.length < size && pools.some(pool => pool.length)) {
      for (const pool of shuffle(pools, random)) {
        if (ids.length === size) break;
        if (pool.length) ids.push(pool.pop().line);
      }
    }
    return { weak, ids, picks: [], feedback: false };
  }

  function fresh() {
    const stats = Object.fromEntries(topics.map(topic => [topic, { hits: 0, total: 0 }]));
    return { stats, round: deal(stats, false), history: [] };
  }

  const current = ({ ids, picks, feedback }) => byId.get(ids[picks.length - Number(feedback)]);
  const score = ({ ids, picks }) => picks.filter((pick, i) => pick === byId.get(ids[i]).expected).length;
  const complete = round => round.picks.length === round.ids.length;

  function answer({ round, stats, history }, value) {
    if (round.feedback || complete(round)) return false;
    const q = current(round);
    const text = fold(value);
    if (!text) return false;
    // -1 means a typed miss outside the options. Never retain free text.
    const pick = q.choices.findIndex(choice => fold(choice) === text);
    round.picks.push(pick);
    round.feedback = true;
    const stat = stats[q.topic];
    stat.total++;
    if (pick === q.expected) stat.hits++;
    if (complete(round)) {
      history.unshift({ hits: score(round), total: round.ids.length, weak: round.weak, at: Date.now() });
      if (history.length > historyLimit) history.pop();
    }
    return true;
  }

  const natural = n => Number.isSafeInteger(n) && n >= 0;
  const validScore = s => natural(s?.total) && natural(s.hits) && s.hits <= s.total;
  function restore(data) {
    const { stats, round, history } = data;
    const { ids, picks, feedback, weak } = round;
    if (!topics.every(topic => validScore(stats[topic])) ||
        !Array.isArray(history) || history.length > historyLimit ||
        !history.every(h => validScore(h) && h.total > 0 && h.total <= size &&
          typeof h.weak === 'boolean' && natural(h.at) && h.at <= 8640000000000000) ||
        typeof weak !== 'boolean' || typeof feedback !== 'boolean' ||
        !Array.isArray(ids) || !ids.length || ids.length > size || new Set(ids).size !== ids.length ||
        !ids.every(id => byId.has(id)) || !Array.isArray(picks) ||
        picks.length > ids.length || (feedback ? !picks.length : complete(round)) ||
        !picks.every((p, i) => Number.isInteger(p) && p >= -1 && p < byId.get(ids[i]).choices.length)) {
      throw new Error('Invalid grammar progress');
    }
    return data;
  }

  const api = { topics, bank, weakTopics, deal, fresh, current, score, complete, answer, restore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceGrammar = api;
})(globalThis);
