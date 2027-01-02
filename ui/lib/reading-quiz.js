// Every stem and detail option is a span of the open article. Meanings are
// restricted to that article's words, never distractors from the whole book.
(function (root) {
  'use strict';
  const { context } = root.GlanceArticle || require('./reader-article.js');
  const fold = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
  const shuffle = list => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };

  // Keep a short lookup on the bookmark so an unsaved word is still usable
  // after reopening, without sending the term back to the provider.
  function gloss(definition, word) {
    const lines = definition.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length > 1 && fold(lines[0]).startsWith(word)) lines.shift();
    const meaning = (lines[0] || '').replace(/^(?:【语境】|【語境】|\[语境\]|[a-z/]{1,6}\. )[:： ]*/i, '').trim();
    return !meaning || fold(meaning) === word || meaning.length > 500 ? '' : meaning;
  }

  function localWords(article) {
    const words = new Set();
    for (const { form } of article.tokens) {
      if (form.state !== 'fresh' || article.meanings.has(form.key)) continue;
      if (form.key.length >= 3 && !/^(the|and|for|with|from|was|were|are|that|this|his|her|its|has|had|but|not|you|she|they)$/.test(form.key)) {
        words.add(form.key);
        if (words.size === 512) break;
      }
    }
    return [...words];
  }

  function passages({ text, tokens }) {
    const result = [];
    let start = 0, cursor = 0;
    for (const boundary of text.matchAll(/[.!?]+["'”’)]*(?=\s|$)|[\r\n]+|$/gu)) {
      const end = boundary.index + boundary[0].length;
      if (boundary[0] === '.' && /\b(?:Mr|Mrs|Ms|Dr|Prof|St|e\.g|i\.e)$/i.test(text.slice(Math.max(0, end - 6), end - 1))) continue;
      const first = cursor;
      while (cursor < tokens.length && tokens[cursor].start < end) cursor++;
      const sentence = text.slice(start, end).trim();
      const words = tokens.slice(first, cursor);
      if (sentence) {
        const part = { sentence, words, index: result.length, bounded: Array.from(sentence).length <= 220 };
        // Never manufacture an ending by clipping a long sentence. It can
        // still supply a bounded, verbatim context for a meaning question.
        if (words.length >= 3 && part.bounded) {
          part.cut = words[Math.floor(words.length / 2)].start;
          part.left = text.slice(start, part.cut).trim();
          part.right = text.slice(part.cut, end).trim();
        }
        result.push(part);
      }
      start = end;
    }
    return result;
  }

  function options(answer, alternatives) {
    const seen = new Set([fold(answer)]), choices = [answer];
    for (const value of alternatives) {
      if (!value || seen.has(fold(value))) continue;
      choices.push(value);
      seen.add(fold(value));
      if (choices.length === 3) break;
    }
    if (choices.length < 2) return null;
    shuffle(choices);
    return { choices, expected: choices.indexOf(answer) };
  }

  function create(article, local = []) {
    const dictionary = new Map(local), candidates = new Map();
    const meaningOf = ({ entry, word, key }) => entry
      ? gloss(entry.gloss?.trim() || entry.definition || '', word)
      : article.meanings.get(key) || gloss(dictionary.get(word) || '', word);
    const parts = passages(article);
    const facts = parts.filter(p => p.cut);
    const frequency = new Map();
    for (const { sentence } of parts) {
      const key = fold(sentence);
      frequency.set(key, (frequency.get(key) || 0) + 1);
    }
    for (const part of parts) {
      if (part.words.length < 2) continue;
      for (const token of part.words) {
        const { form } = token, { word, state, entry, key } = form;
        if (state !== 'learning' && state !== 'fresh') continue;
        const rank = article.added.has(key) || article.looked.has(key) ? 0 : entry ? 1 : 2;
        if (candidates.has(word) && candidates.get(word).rank <= rank) continue;
        const meaning = meaningOf(form);
        if (!meaning) continue;
        const sentence = part.bounded ? part.sentence : context(article.text, token);
        const start = article.text.lastIndexOf(sentence, token.start);
        if (start < 0 || token.start + token.raw.length > start + sentence.length) continue;
        candidates.set(word, { word, token, part, meaning, sentence, rank, start });
      }
    }

    const pool = shuffle([...candidates.values()]).sort((a, b) => a.rank - b.rank);
    const questions = [], used = new Set(), clues = new Map();
    const meanings = [...new Map(pool.map(item => [fold(item.meaning), item.meaning])).values()].slice(0, 3);
    for (const p of facts) {
      for (const side of ['left', 'right']) {
        const key = side + fold(p[side]);
        clues.set(key, (clues.get(key) || 0) + 1);
      }
    }
    function detail(item) {
      const { part, token, word } = item;
      if (!part.cut || facts.length < 2) return;
      // When there is enough evidence, test the sequence of events with
      // whole sentences. A repeated anchor can have two different neighbours.
      if (facts.length >= 3) {
        for (const direction of [-1, 1]) {
          const anchor = parts[part.index + direction];
          if (!anchor?.cut || frequency.get(fold(anchor.sentence)) !== 1) continue;
          const choices = options(part.sentence, facts.filter(p => p !== anchor).map(p => p.sentence));
          if (choices) return { kind: direction < 0 ? 'after' : 'before', clue: anchor.sentence, ...choices };
        }
      }
      const ending = token.start >= part.cut;
      const [hint, answer] = ending ? ['left', 'right'] : ['right', 'left'];
      if (clues.get(hint + fold(part[hint])) > 1) return;
      if (part.words.some(t => (t.start >= part.cut) !== ending && t.form.word === word)) return;
      const choices = options(part[answer], facts.filter(p => p !== part).map(p => p[answer]));
      if (choices) return { kind: ending ? 'ending' : 'beginning', clue: part[hint], ...choices };
    }
    function meaning(item) {
      const choices = options(item.meaning, meanings);
      if (choices) {
        const labels = choices.choices.map(value => pool.find(x => x.meaning === value).token.raw);
        return { kind: 'meaning', clue: item.sentence, labels, ...choices };
      }
      // Even a single lookup can be practised against other words from its sentence.
      const others = item.part.words.filter(t => t.form.word !== item.word &&
        t.start >= item.start && t.start < item.start + item.sentence.length);
      // Mastered and archived words can still be valid answers in this quote.
      if (others.some(t => fold(meaningOf(t.form)) === fold(item.meaning))) return;
      const words = options(item.token.raw, others.map(t => t.raw));
      if (words) return { kind: 'word', clue: item.sentence, ...words };
    }

    // Alternate the two skills. Use each target once, except when a single
    // known meaning is all we have for both tasks.
    for (let round = 0; round < 3; round++) {
      const previous = questions.length;
      for (const build of [detail, meaning]) {
        for (const item of pool) {
          if (used.has(item.word) && (pool.length > 1 || round > 0)) continue;
          if (build === detail && questions.some(q => q.sentence === item.sentence)) continue;
          const question = build(item);
          if (!question) continue;
          const { word, meaning: label, sentence, token } = item;
          questions.push({ ...question, word, meaning: label, sentence, token,
            offset: token.start - item.start, miss: miss(item) });
          used.add(word);
          break;
        }
      }
      if (used.size === pool.length || previous === questions.length) break;
    }
    return questions;
  }

  function miss({ token, meaning, sentence }) {
    const { word, entry } = token.form;
    const marker = entry ? { word: entry.word, added: entry.added, due: entry.due, reviews: entry.reviews } : null;
    return { word: entry?.word ?? word, marker, sentence, meaning: entry?.gloss?.trim() || entry?.definition?.trim() || meaning };
  }

  const api = { create, localWords, gloss };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceReadingQuiz = api;
})(globalThis);
