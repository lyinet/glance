// Only static message names and product aliases enter the index. Never scrape
// a settings row: it can contain editable fields and live diagnostic output.
(function (root) {
  // ASCII and basic CJK unified ideographs are already in NFKC. A single
  // character outside those ranges sends the whole query through NFKC.
  function normalizeQuery(text) {
    if (/[^\x00-\x7f\u4e00-\u9fff]/.test(text)) text = text.normalize('NFKC');
    return text.toLowerCase();
  }

  const { clz32 } = Math;

  // Index prefixes on demand in blocks of 32 rows. A block has 256
  // single-unit slots and 256 pair slots. Compare the entire numeric key
  // before reusing a mask, including for non-ASCII and surrogate pairs.
  function prefixMask(prefixes, texts, base, term) {
    const first = term.charCodeAt(0);
    const single = term.length === 1;
    const second = single ? 0 : term.charCodeAt(1);
    const key = single ? first : (first << 16) | second;
    const slot = single ? first & 255 : 256 + ((first * 33 + second) & 255);
    const offset = (base >>> 5) * 512 + slot;
    const saved = prefixes[offset];
    if (saved && saved.key === key) return saved.mask;

    const prefix = term.length > 2 ? term.slice(0, 2) : term;
    let mask = 0;
    for (let i = base; i < base + 32 && i < texts.length; i++) {
      if (texts[i].includes(prefix)) mask |= 1 << (i - base);
    }
    // ASCII slots can also remember absence without storing input text.
    if (mask || (single && first < 128)) prefixes[offset] = { key, mask };
    return mask;
  }

  // Partial words and completed words can share a prefix. Keep their exact
  // masks separate and only retain short substrings of the static text.
  function termMask(prefixes, words, texts, base, term) {
    const length = term.length;
    if (length <= 2) return prefixMask(prefixes, texts, base, term);
    const slot = (term.charCodeAt(0) * 33 + term.charCodeAt(length - 1) + length) & 255;
    const offset = (base >>> 5) * 256 + slot;
    const saved = words[offset];
    if (saved && saved.word === term) return saved.mask;

    let mask = 0;
    let word;
    let bits = prefixMask(prefixes, texts, base, term);
    for (; bits; bits &= bits - 1) {
      const bit = bits & -bits;
      const text = texts[base + 31 - clz32(bit)];
      const at = text.indexOf(term);
      if (at < 0) continue;
      if (!mask && length <= 32) word = text.slice(at, at + length);
      mask |= bit;
    }
    if (word) words[offset] = { word, mask };
    return mask;
  }

  function matchesQuery(text, pending, terms) {
    if (!terms) return text.includes(pending);
    for (let i = 0; i < terms.length; i++) {
      if (!text.includes(terms[i])) return false;
    }
    return true;
  }

  function settingEntry(row, group, text) {
    return { row, group, text };
  }

  // Build each result once. The view can supply its own row state without
  // changing the normalized strings used for substring checks.
  function indexSettings(rows, messages, makeEntry = settingEntry) {
    const texts = [];
    const index = [];
    const labels = [];
    for (const row of rows) {
      const keys = row.getAttribute('data-setting').split(/\s+/);
      const aliases = row.getAttribute('data-setting-aliases') || '';
      let count = 0;
      for (const key of keys) {
        const values = messages[key];
        if (!values?.length) {
          labels[count++] = '';
          continue;
        }
        for (let i = 0; i < values.length; i++) labels[count++] = values[i];
      }
      labels[count++] = aliases;
      if (labels.length > count) labels.length = count;
      const text = labels.join(' ').normalize('NFKC').toLowerCase();
      texts.push(text);
      index.push(makeEntry(row, keys[0], text));
    }
    // Whole-query hits used for typing are independent of both term tables.
    const prefixes = [];
    const words = [];
    const verified = [];
    let previous = '';
    let lastTermStart = 0;
    return query => {
      // These single words need no folding, trimming or splitting.
      const simpleWord = /^[a-z0-9\u4e00-\u9fff]+$/.test(query);
      const normalized = simpleWord ? query : normalizeQuery(query).trim();
      if (!normalized) {
        previous = '';
        return index.slice();
      }
      // Look up both units for the second keystroke. After that, narrow
      // the previous matches only if the normalized prefix still holds.
      const same = normalized === previous;
      const reuse = same || (previous.length > 1 && normalized.startsWith(previous));
      // A prefix extension cannot change the completed terms. Recheck the
      // last term and anything appended to it, including new words.
      if (!reuse) lastTermStart = 0;
      const pending = lastTermStart ? normalized.slice(lastTermStart) : normalized;
      const terms = !simpleWord && /\s/.test(pending) ? pending.split(/\s+/) : null;
      if (terms) lastTermStart = normalized.length - terms[terms.length - 1].length;
      const exact = same || !reuse;
      const next = [];
      for (let base = 0; base < index.length; base += 32) {
        const block = base >>> 5;
        let mask;
        if (reuse) mask = verified[block];
        else if (terms) {
          mask = -1;
          for (let j = 0; j < terms.length && mask; j++) {
            mask &= termMask(prefixes, words, texts, base, terms[j]);
          }
        } else mask = termMask(prefixes, words, texts, base, normalized);
        let hits = 0;
        for (let bits = mask; bits; bits &= bits - 1) {
          const bit = bits & -bits;
          const i = base + 31 - clz32(bit);
          if (exact || matchesQuery(texts[i], pending, terms)) {
            hits |= bit;
            next.push(index[i]);
          }
        }
        verified[block] = hits;
      }
      previous = normalized;
      return next;
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = indexSettings;
  else root.indexSettings = indexSettings;
})(globalThis);
