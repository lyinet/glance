// Only static message names and product aliases enter the index. Never scrape
// a settings row: it can contain editable fields and live diagnostic output.
(function (root) {
  // ASCII and basic CJK unified ideographs are already in NFKC. A single
  // character outside those ranges sends the whole query through NFKC.
  function normalizeQuery(text) {
    if (/[^\x00-\x7f\u4e00-\u9fff]/.test(text)) text = text.normalize('NFKC');
    return text.toLowerCase();
  }

  // Already normalized input: zero for one word, or the space between two.
  // Other casing, separators and longer phrases need the full parser.
  function simpleSeparator(text) {
    let space = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || (c >= 0x4e00 && c <= 0x9fff)) continue;
      if (c !== 32 || space || i === 0 || i === text.length - 1) return -1;
      space = i;
    }
    return space;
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
  function termMask(prefixes, words, recent, texts, base, term) {
    const length = term.length;
    if (length <= 2) return prefixMask(prefixes, texts, base, term);
    const slot = (term.charCodeAt(0) * 33 + term.charCodeAt(length - 1) + length) & 255;
    const block = base >>> 5;
    const offset = block * 256 + slot;
    const saved = words[offset];
    if (saved && saved.word === term) return saved.mask;

    let mask = 0;
    let word;
    // Only a complete single-term mask can narrow a longer word. Using a
    // previous multi-word intersection here could permanently hide rows.
    const last = recent[block];
    let bits = last && term.startsWith(last.word)
      ? last.mask : prefixMask(prefixes, texts, base, term);
    for (; bits; bits &= bits - 1) {
      const bit = bits & -bits;
      const text = texts[base + 31 - clz32(bit)];
      const at = text.indexOf(term);
      if (at < 0) continue;
      if (!mask && length <= 32) word = text.slice(at, at + length);
      mask |= bit;
    }
    if (word) {
      const entry = { word, mask };
      words[offset] = entry;
      recent[block] = entry;
    }
    return mask;
  }

  function settingEntry(row, group, text) {
    return { row, group, text };
  }

  // Build each result once. The view can supply its own row state without
  // changing the normalized strings used for substring checks.
  function indexSettings(rows, messages, makeEntry = settingEntry) {
    const raw = [];
    const groups = [];
    const nodes = [];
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
      raw.push(labels.join(' '));
      nodes.push(row);
      groups.push(keys[0]);
    }

    // Batch the Unicode conversion. NUL survives NFKC and separates casing
    // contexts (e.g. final sigma). An extra field means a label contained
    // a literal NUL, so convert each row separately to keep its boundaries.
    let texts = raw.join('\0').normalize('NFKC').toLowerCase().split('\0');
    if (texts.length !== raw.length) {
      texts = raw.map(text => text.normalize('NFKC').toLowerCase());
    }
    const index = nodes.map((row, i) => makeEntry(row, groups[i], texts[i]));
    const prefixes = [];
    const words = [];
    const recent = [];
    return query => {
      if (!query.length) return index.slice();
      let first = query;
      let second, terms;
      const space = simpleSeparator(query);
      if (space > 0) {
        first = query.slice(0, space);
        second = query.slice(space + 1);
      } else if (space < 0) {
        first = normalizeQuery(query).trim();
        if (!first) return index.slice();
        if (/\s/.test(first)) {
          terms = first.split(/\s+/);
          first = terms[0];
        }
      }

      // Cached terms are independent, including on backspace or reordering.
      // No query string needs to survive this call.
      const next = [];
      for (let base = 0; base < index.length; base += 32) {
        let mask = termMask(prefixes, words, recent, texts, base, first);
        if (second && mask) {
          mask &= termMask(prefixes, words, recent, texts, base, second);
        } else if (terms) {
          for (let j = 1; j < terms.length && mask; j++) {
            mask &= termMask(prefixes, words, recent, texts, base, terms[j]);
          }
        }
        for (; mask; mask &= mask - 1) {
          next.push(index[base + 31 - clz32(mask & -mask)]);
        }
      }
      return next;
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = indexSettings;
  else root.indexSettings = indexSettings;
})(globalThis);
