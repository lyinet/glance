(function (root) {
  'use strict';
  const bands = root.GlanceVocabularyBank || require('./vocabulary-bank.js');
  const minimum = 3, total = minimum * bands.length + 5;

  // Of four random picks, expect one hit for every three misses. An honest
  // "unknown" counts in the denominator but never incurs a guessing penalty.
  function rate({ seen, checked, hits }) {
    return seen ? Math.max(0, (hits * 4 - checked) / (3 * seen)) : 0;
  }

  function estimate(scores) {
    const rates = scores.map(rate);
    const size = Math.round(bands.reduce((sum, { end }, i) =>
      sum + (end - (bands[i - 1]?.end ?? 0)) * rates[i], 0));
    return { rates, size, band: bands.findIndex(b => size <= b.end) };
  }

  function nextBand(scores, current, correct) {
    // Move in the direction of the last answer while covering every band.
    const direction = correct ? 1 : -1;
    if (scores.some(s => s.seen < minimum)) {
      for (const step of [direction, -direction]) {
        for (let i = current + step; scores[i]; i += step) {
          if (scores[i].seen < minimum) return i;
        }
        if (scores[current].seen < minimum) return current;
      }
    }
    // Spend the final probes on uncertain bands near the provisional level.
    const { rates, band } = estimate(scores);
    const priority = scores.map((s, i) =>
      Math.abs(rates[i] - 0.5) + (s.seen - minimum) * 0.15 + Math.abs(i - band) * 0.08);
    return priority.indexOf(Math.min(...priority));
  }

  function shuffle(items, random) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function round(random = Math.random) {
    const pool = bands.map(b => shuffle(b.groups.flat(), random));
    const scores = bands.map(() => ({ seen: 0, checked: 0, hits: 0 }));
    let band = 1, number = 0, card;
    function draw() {
      const target = pool[band].pop();
      const group = bands[band].groups.find(g => g.includes(target));
      const others = shuffle(group.filter(w => w !== target), random).slice(0, 3);
      card = { number: ++number, band, target, choices: shuffle([target, ...others], random) };
    }
    draw();
    return {
      get card() { return card; },
      get results() { return card ? null : scores; },
      answer(choice) {
        if (!card || (choice !== null && !card.choices.includes(choice))) return;
        const correct = choice === card.target;
        scores[band].seen++;
        if (choice !== null) scores[band].checked++;
        if (correct) scores[band].hits++;
        if (number === total) card = null;
        else {
          band = nextBand(scores, band, correct);
          draw();
        }
      },
    };
  }

  function daily(band, load) {
    if (!load) return 3;
    return Math.min(4 + 2 * band, Math.max(0, load.goal - load.done - load.due));
  }

  const count = n => Number.isSafeInteger(n) && n >= 0;
  function validLoad(load) {
    return count(load?.goal) && load.goal >= 5 && load.goal <= 100 && count(load.done) && count(load.due);
  }
  function validRecord(row) {
    return count(row?.at) && row.at > 0 && row.at < 8640000000000000 &&
      (row.load === null || validLoad(row.load)) &&
      Array.isArray(row.scores) && row.scores.length === bands.length &&
      row.scores.every(s => count(s?.seen) && s.seen >= minimum &&
        count(s.checked) && s.checked <= s.seen && count(s.hits) && s.hits <= s.checked) &&
      row.scores.reduce((sum, s) => sum + s.seen, 0) === total;
  }

  const api = { bands, total, rate, estimate, round, daily, validLoad, validRecord };
  if (typeof module !== 'undefined') module.exports = api;
  else root.GlanceVocabularyTest = api;
})(globalThis);
