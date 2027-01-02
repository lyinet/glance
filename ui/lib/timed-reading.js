(function (root) {
  'use strict';
  const passages = root.GlanceTimedPassages || require('./timed-passages.js');
  const messages = root.GlanceMessages || require('./messages.js');
  const article = root.GlanceArticle || require('./reader-article.js');
  const catalog = new Map();
  const english = key => messages[key][0];

  // Use the article reader's tokenizer for both the word count and the card example.
  function prepare(passage) {
    if (catalog.has(passage.id)) return catalog.get(passage.id);
    const paragraphs = passage.parts.map(english);
    const counts = [0];
    for (const text of paragraphs) counts.push(counts.at(-1) + article.create(text, []).tokens.length);
    const { text, tokens } = article.create(paragraphs.join('\n'), []);
    const terms = passage.terms.map(term => {
      const token = tokens.find(t => t.form.key === term.word);
      return { ...term, sentence: article.context(text, token) };
    });
    const story = { ...passage, paragraphs, counts, terms, words: counts.at(-1), ms: passage.seconds * 1000 };
    catalog.set(story.id, story);
    return story;
  }

  // The active paragraph is credited only when confirmed before the deadline.
  function advance(story, parts, elapsed) {
    const expired = elapsed >= story.ms;
    if (!expired) parts++;
    return { parts, elapsed: expired ? story.ms : Math.max(1, Math.floor(elapsed)),
      done: expired || parts === story.parts.length };
  }

  function speed(words, ms) {
    return Math.round(words * 60000 / Math.max(1000, ms));
  }

  function result(record) {
    const story = prepare(passages.find(p => p.id === record.id));
    const { elapsed, parts, correct } = record;
    const read = story.counts[parts], total = story.questions.length;
    const wpm = speed(read, elapsed), accuracy = correct / total;
    const pace = Math.min(1, wpm / story.goal);
    const score = Math.round(100 * read / story.words * accuracy * (0.7 + 0.3 * pace));
    return { score, wpm, correct, total, pct: Math.round(100 * accuracy), read, words: story.words };
  }

  function valid(row) {
    const story = passages.find(p => p.id === row?.id);
    return !!story && Number.isSafeInteger(row.at) && row.at >= 0 && row.at <= 8640000000000000 &&
      Number.isInteger(row.elapsed) && row.elapsed > 0 && row.elapsed <= story.seconds * 1000 &&
      Number.isInteger(row.parts) && row.parts >= 0 && row.parts <= story.parts.length &&
      (row.parts === story.parts.length) === (row.elapsed < story.seconds * 1000) &&
      Number.isInteger(row.correct) && row.correct >= 0 && row.correct <= story.questions.length;
  }

  function validProgress(id, progress) {
    const story = passages.find(p => p.id === id);
    if (!story || !progress) return false;
    const { startedAt, spent = 0, elapsed, parts, picks, feedback } = progress;
    const limit = story.seconds * 1000;
    if (!Number.isSafeInteger(startedAt) || startedAt < 0 || startedAt > 8640000000000000 ||
        !Number.isInteger(spent) || spent < 0 || spent > limit ||
        !Number.isInteger(parts) || parts < 0 || parts > story.parts.length ||
        !Array.isArray(picks) || picks.length >= story.questions.length ||
        typeof feedback !== 'boolean' || (feedback && !picks.length)) return false;
    if (elapsed === null) return parts < story.parts.length && !picks.length;
    return Number.isInteger(elapsed) && elapsed > 0 && elapsed <= limit &&
      (parts === story.parts.length) === (elapsed < limit) &&
      picks.every((choice, i) => Number.isInteger(choice) && choice >= 0 && choice < story.questions[i].options.length);
  }

  function restore(data) {
    if (!Array.isArray(data?.history) || data.history.length > 50 || !data.history.every(valid) ||
        !data.best || typeof data.best !== 'object' || Array.isArray(data.best) ||
        !Object.entries(data.best).every(([id, row]) => valid(row) && id === row.id))
      throw new Error('Invalid timed reading records');
    for (const row of data.history) {
      const best = data.best[row.id];
      if (!best || result(row).score > result(best).score) data.best[row.id] = row;
    }
    // Earlier records had only history and best scores.
    const progress = data.progress === undefined ? {} : data.progress;
    if (!progress || typeof progress !== 'object' || Array.isArray(progress) ||
        !Object.entries(progress).every(([id, saved]) => validProgress(id, saved)))
      throw new Error('Invalid timed reading progress');
    return { ...data, progress };
  }

  // A wall-clock correction between loads cannot undo time already measured
  // by the monotonic clock. Older drafts have only the start timestamp.
  function resume(story, saved, now) {
    const startedAt = saved?.startedAt ?? now;
    const spent = Math.max(saved?.spent ?? 0, now - startedAt);
    const elapsed = saved?.elapsed ?? (spent >= story.ms ? story.ms : null);
    const parts = saved?.parts ?? 0;
    const picks = saved?.picks.slice() ?? [];
    const index = picks.length - (saved?.feedback ? 1 : 0);
    const correct = picks.filter((pick, i) => pick === story.questions[i].answer).length;
    return { startedAt, spent, elapsed, parts, picks, index, correct, pick: picks[index] ?? null,
      phase: elapsed === null ? 'reading' : 'quiz' };
  }

  function record(data, row) {
    const last = data.history.find(h => h.id === row.id);
    const best = data.best[row.id];
    const { score } = result(row);
    const improved = !best || score > result(best).score;
    if (improved) data.best[row.id] = row;
    data.history.unshift(row);
    data.history.length = Math.min(50, data.history.length);
    return { improved, change: last ? score - result(last).score : null };
  }

  const api = { passages, prepare, advance, speed, result, restore, resume, record };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceTimedReading = api;
})(globalThis);
