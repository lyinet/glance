(function (root) {
  'use strict';
  const { roots, variants, prefixes, suffixes } = root.GlanceRootTable || require('./root-table.js');
  const key = 'glance.rootStories.v1';
  const byRoot = new Map(roots.map(item => [item.id, item]));
  const patterns = new Map();
  for (const { words } of roots) {
    for (const split of words) patterns.set(split.replaceAll('+', ''), split);
  }

  function parse(split) {
    const ids = [];
    const negative = /^(?:in\+(?:vis\+ible|cred|aud\+ible|act\+ive|form\+al)|im\+mov)/.test(split);
    const parts = split.split('+').map(text => {
      const item = byRoot.get(variants[text] || text);
      if (item) {
        ids.push(item.id);
        return { text, root: item.id, meaning: item.meaning };
      }
      const prefix = negative && (text === 'in' || text === 'im') ? 'partNon' : prefixes[text];
      return { text, meaning: ids.length ? suffixes[text] : prefix };
    });
    return { split, ids, parts };
  }

  function inflection(base, ending) {
    if (ending === 's') return !/(?:s|x|z|ch|sh)$/.test(base);
    if (ending === 'es') return /(?:s|x|z|ch|sh)$/.test(base);
    if (ending === 'd') return base.endsWith('e');
    return (ending === 'ed' || ending === 'ing') && !base.endsWith('e');
  }

  function analyze(word) {
    const plain = word.trim().toLowerCase();
    if (patterns.has(plain)) return parse(patterns.get(plain));
    // Never infer a family from a substring or a shared prefix alone.
    for (const ending of ['s', 'es', 'ed', 'd', 'ing']) {
      if (!plain.endsWith(ending)) continue;
      const base = plain.slice(0, -ending.length);
      if (patterns.has(base) && inflection(base, ending)) return parse(patterns.get(base) + '+' + ending);
    }
    return null;
  }

  function validSplit(split) {
    if (typeof split !== 'string' || split.length > 80) return false;
    const word = split.replaceAll('+', '');
    if (patterns.has(word)) return patterns.get(word) === split;
    const cut = split.lastIndexOf('+');
    if (cut < 0) return false;
    const stem = split.slice(0, cut), base = stem.replaceAll('+', '');
    return patterns.get(base) === stem && inflection(base, split.slice(cut + 1));
  }

  // Only spelling splits cross sessions. Always rebuild membership and use
  // the current Wordbook markers, even on a cache hit or a language change.
  function indexBook(entries, storage) {
    const cache = new Map(), cards = new Map();
    const groups = new Map(roots.map(item => [item.id, []]));
    let raw, unavailable = false;
    try {
      storage ??= root.localStorage;
      raw = storage.getItem(key);
      const saved = raw ? JSON.parse(raw) : [];
      if (Array.isArray(saved)) {
        for (const split of saved) {
          if (validSplit(split)) cache.set(split.replaceAll('+', ''), split);
        }
      }
    } catch { /* A damaged cache can be rebuilt entirely from local data. */ }
    const splits = [];
    for (const entry of entries) {
      const word = entry.word.trim().toLowerCase();
      if (entry.archived || cards.has(word) || !/^[a-z]+$/.test(word)) continue;
      const split = cache.get(word);
      const result = split ? parse(split) : analyze(word);
      if (!result) continue;
      splits.push(result.split);
      const card = { ...result, entry };
      cards.set(word, card);
      for (const id of result.ids) groups.get(id).push(card);
    }
    const encoded = JSON.stringify(splits);
    if (raw !== encoded) {
      try { storage.setItem(key, encoded); } catch { unavailable = true; }
    }
    return { cards, groups, unavailable };
  }

  const api = { roots, byRoot, analyze, indexBook };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceRootAnalysis = api;
})(globalThis);
