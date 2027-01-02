// Paragraph boundaries refer to the source, independent of the reader's 100-word pages.
(function (root) {
  'use strict';
  const { metrics, difficulty } = root.GlanceArticleAnalysis || require('./article-analysis.js');
  const measurements = new WeakMap();

  // The reader replaces counts when a word is added. Reuse the measurements
  // across page turns, and build the sorted lists only when the guide opens.
  function measure({ text, tokens, counts }) {
    const cached = measurements.get(counts);
    if (cached) return cached;
    const paragraphs = [], hardAt = new Uint32Array(tokens.length);
    let index = 0, hard = 0;
    for (const line of text.matchAll(/[^\r\n\u2028\u2029]+/gu)) {
      const end = line.index + line[0].length;
      if (index >= tokens.length) break;
      if (tokens[index].start >= end) continue;
      const first = index, number = paragraphs.length + 1;
      const stats = { hits: 0, learning: 0, archived: 0, mastered: 0 };
      for (; index < tokens.length && tokens[index].start < end; index++) {
        const { state } = tokens[index].form;
        stats[state === 'fresh' ? 'hits' : state]++;
      }
      stats.words = index - first;
      const values = metrics(stats), challenging = values.level === 'articleHard';
      if (challenging) {
        hard++;
        hardAt.fill(number, first, index);
      }
      paragraphs.push({ number, first, start: line.index, end, stats, ...values, challenging, score: difficulty(stats) });
    }
    const result = { paragraphs, hard, hardAt };
    if (counts) measurements.set(counts, result);
    return result;
  }

  function plan(article) {
    const { text, tokens } = article, terms = new Map();
    const { paragraphs: lines, hard } = measure(article);
    const paragraphs = lines.map(row => {
      const { number, first, stats, challenging } = row;
      const fresh = new Set();
      for (let index = first; index < first + stats.words; index++) {
        const token = tokens[index], { word, state } = token.form;
        if (state !== 'fresh') continue;
        let term = terms.get(word);
        if (!term) {
          term = { word, hits: 0, hardHits: 0, paragraphs: 0, index, token, number };
          terms.set(word, term);
        }
        term.hits++;
        if (!fresh.has(word)) term.paragraphs++;
        fresh.add(word);
        if (challenging) {
          // Prefer the first challenging example as the sighting on a new card.
          if (!term.hardHits) Object.assign(term, { index, token, number });
          term.hardHits++;
        }
      }
      const excerpt = Array.from(text.slice(row.start, row.end).trim());
      return { ...row, words: [...fresh], excerpt: excerpt.slice(0, 84).join('') + (excerpt.length > 84 ? '…' : '') };
    });
    const order = [...paragraphs].sort((a, b) => a.score - b.score || a.number - b.number);
    order.forEach((row, i) => { row.rank = i + 1; });
    const words = [...terms.values()].sort((a, b) =>
      b.hardHits - a.hardHits || b.hits - a.hits || b.paragraphs - a.paragraphs || a.index - b.index);
    return { paragraphs, order, hard, words };
  }

  const api = { measure, plan };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceParagraphAnalysis = api;
})(globalThis);
