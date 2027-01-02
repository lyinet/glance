// A single on-device article. Only its source and bookmark are authoritative.
// Rebuild word states from the current, unfiltered Wordbook on every open.
(function (root) {
  'use strict';
  const { clozeForms, SRS_INTERVALS } = root.GlanceHelpers || require('./helpers.js');
  const limit = 128 * 1024;
  const pageSize = 100;
  const normalize = value => value.toLowerCase().replaceAll('’', "'").replaceAll('‑', '-');

  function create(text, entries, saved) {
    if (typeof text !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw 'readerInvalid';
    if (text.length > limit || new TextEncoder().encode(text).length > limit) throw 'readerTooLarge';
    const tokens = [], forms = new Map();
    // Match the whole Unicode token first, so café and id42 never become caf and id.
    for (const match of text.matchAll(/[\p{L}\p{M}\p{N}_]+(?:['’‑-][\p{L}\p{M}\p{N}_]+)*/gu)) {
      const raw = match[0];
      if (raw.length > 80 || !/^[a-z]+(?:['’‑-][a-z]+)*$/i.test(raw)) continue;
      const key = normalize(raw);
      if (!forms.has(key)) forms.set(key, { key, candidates: clozeForms(key), hits: 0 });
      const form = forms.get(key);
      form.hits++;
      tokens.push({ raw, start: match.index, form });
    }
    if (!tokens.length) throw 'readerInvalid';

    const book = new Map(entries.map(entry => [normalize(entry.word), entry]));
    const pages = Math.ceil(tokens.length / pageSize);
    const index = Number.isInteger(saved?.index) && saved.index >= 0 && saved.index < tokens.length ? saved.index : 0;
    const scroll = Number.isFinite(saved?.scroll) && saved.scroll > 0 ? saved.scroll : 0;
    const restore = list => new Set(Array.isArray(list) ? list.filter(word => forms.has(word)) : []);
    const looked = restore(saved?.looked), added = restore(saved?.added);
    const meanings = new Map();
    if (Array.isArray(saved?.meanings)) {
      for (const pair of saved.meanings.slice(-128)) {
        if (!Array.isArray(pair)) continue;
        const [word, meaning] = pair;
        if (looked.has(word) && typeof meaning === 'string' && meaning.length <= 500 && meaning.trim()) {
          meanings.set(word, meaning.trim());
        }
      }
    }
    const article = {
      text, tokens, index, scroll, pages, looked, added, meanings, finished: saved?.finished === true,
      get page() { return Math.floor(this.index / pageSize); },
      snapshot() {
        return { text, index: this.index, scroll: this.scroll, finished: this.finished,
          looked: [...looked], added: [...added], meanings: [...meanings].slice(-128), counts: this.counts };
      },
      include(entry) {
        book.set(normalize(entry.word), entry);
        classify();
      },
    };

    function classify() {
      let hits = 0;
      const unique = { fresh: new Set(), learning: new Set(), mastered: new Set(), archived: new Set() };
      for (const form of forms.values()) {
        const word = form.candidates.find(key => book.has(key)) ?? form.key;
        const entry = book.get(word);
        const state = !entry ? 'fresh' : entry.archived ? 'archived'
          : entry.stage >= SRS_INTERVALS.length ? 'mastered' : 'learning';
        Object.assign(form, { entry, state, word });
        if (!entry) hits += form.hits;
        unique[state].add(word);
      }
      article.counts = { words: tokens.length, hits, fresh: unique.fresh.size, learning: unique.learning.size,
        mastered: unique.mastered.size, archived: unique.archived.size };
    }
    classify();
    return article;
  }

  // Fit the actual occurrence into the sighting limit even in a long sentence
  // or a paragraph without punctuation. Slice by code point at the final cut.
  function context(text, { start, raw }) {
    const end = start + raw.length;
    // Respect the same source line boundaries as the reading guide.
    const before = text.slice(Math.max(0, start - 440), start).split(/[.!?\r\n\u2028\u2029]/u).pop().trimStart();
    const after = text.slice(end, end + 440).match(/^[^.!?\r\n\u2028\u2029]*[.!?]*/u)[0].trimEnd();
    const left = Array.from(before), right = Array.from(after), room = 220 - raw.length;
    const n = Math.min(left.length, Math.max(Math.floor(room / 2), room - right.length));
    return left.slice(left.length - n).join('') + raw + right.slice(0, room - n).join('');
  }

  const api = { limit, pageSize, create, context };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceArticle = api;
})(globalThis);
