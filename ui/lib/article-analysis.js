// Use exactly the same token, inflection and Wordbook rules as Article reader.
(function (root) {
  'use strict';
  const { create, limit } = root.GlanceArticle || require('./reader-article.js');
  const historyLimit = 12;

  function analyze(text, entries) {
    const { tokens, counts } = create(text, entries);
    const { words, hits, fresh } = counts;
    const stats = { words, hits, fresh, mastered: 0, learning: 0, archived: 0 };
    const seen = new Set(), rows = [];
    for (const token of tokens) {
      const { state, word, hits } = token.form;
      if (state !== 'fresh') stats[state]++;
      else if (!seen.has(word)) {
        seen.add(word);
        rows.push({ word, hits, token });
      }
    }
    // The first occurrence supplies the context for a selected word.
    rows.sort((a, b) => b.hits - a.hits || a.word.localeCompare(b.word, 'en'));
    return { stats, rows };
  }

  function metrics({ words, hits, mastered, learning, archived }) {
    // Each unmastered Wordbook occurrence contributes a tenth of a new one.
    // Compare before rounding. This is personal reading difficulty, not CEFR.
    const load = 10 * hits + learning + archived;
    const level = 2 * load <= words ? 'articleEasy' : 2 * load <= 3 * words ? 'articleModerate' : 'articleHard';
    const density = Math.round(hits * 1000 / words);
    return { level, density: density / 10, coverage: (1000 - density) / 10,
      mastery: Math.round(mastered * 1000 / words) / 10 };
  }

  // History holds only numeric snapshots. Never persist pasted text or terms.
  function validRecord(row) {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== 7) return false;
    const { at, words, hits, fresh, mastered, learning, archived } = row;
    return Number.isSafeInteger(at) && at > 0 && at <= 8.64e15 &&
      [words, hits, fresh, mastered, learning, archived].every(n => Number.isInteger(n) && n >= 0) &&
      words > 0 && words <= limit && words === hits + mastered + learning + archived &&
      fresh <= hits && (hits === 0) === (fresh === 0);
  }

  const api = { analyze, metrics, validRecord, historyLimit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceArticleAnalysis = api;
})(globalThis);
