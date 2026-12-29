// Only static message names and product aliases enter the index. Never scrape
// a settings row: it can contain editable fields and live diagnostic output.
(function (root) {
  // ASCII and basic CJK unified ideographs are already in NFKC. A single
  // character outside those ranges sends the whole query through NFKC.
  function normalizeQuery(text) {
    if (/[^\x00-\x7f\u4e00-\u9fff]/.test(text)) text = text.normalize('NFKC');
    return text.toLowerCase();
  }

  // Adjacent UTF-16 units work for all three languages. Both hash collisions
  // and rows sharing a bit (every 32 rows) only add candidates to verify.
  const pairSlots = 1024;
  const singleSlots = 256;
  function singleKey(code) {
    return pairSlots + (code & (singleSlots - 1));
  }

  function pairKey(first, second) {
    return (first * 131 + second) & (pairSlots - 1);
  }

  function candidatesFor(buckets, term, mask) {
    if (term.length === 1) return mask & buckets[singleKey(term.charCodeAt(0))];
    for (let i = 1; i < term.length && mask; i++) {
      mask &= buckets[pairKey(term.charCodeAt(i - 1), term.charCodeAt(i))];
    }
    return mask;
  }

  function containsAll(text, terms) {
    for (let i = 0; i < terms.length; i++) {
      if (!text.includes(terms[i])) return false;
    }
    return true;
  }

  function indexSettings(rows, messages) {
    const index = [];
    const buckets = new Int32Array(pairSlots + singleSlots);
    for (const row of rows) {
      const keys = row.getAttribute('data-setting').split(/\s+/);
      const aliases = row.getAttribute('data-setting-aliases') || '';
      let labels = '';
      for (const key of keys) {
        const values = messages[key];
        if (!values?.length) {
          labels += ' ';
          continue;
        }
        for (let i = 0; i < values.length; i++) labels += (values[i] ?? '') + ' ';
      }
      const text = (labels + aliases).normalize('NFKC').toLowerCase();
      const bit = 1 << index.length;
      let previousCode = 0;
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        buckets[singleKey(code)] |= bit;
        if (i) buckets[pairKey(previousCode, code)] |= bit;
        previousCode = code;
      }
      index.push({ row, group: keys[0], text });
    }
    let previous = '';
    let matches = index;
    return query => {
      const normalized = normalizeQuery(query).trim();
      if (normalized === previous) return matches.slice();
      if (!normalized) {
        previous = '';
        matches = index;
        return matches.slice();
      }
      // Only extending the normalized prefix guarantees a subset. Backspace,
      // replacement and composition can all bring previously hidden rows back.
      const extending = previous !== '' && normalized.startsWith(previous);
      const candidates = extending ? matches : index;
      const terms = /\s/.test(normalized) ? normalized.split(/\s+/) : null;
      // The bits refer to original row positions. Leave all bits set when
      // scanning a narrowed list, and never form a pair across two terms.
      let mask = -1;
      if (!extending) {
        if (terms) {
          for (const term of terms) {
            mask = candidatesFor(buckets, term, mask);
            if (!mask) break;
          }
        } else mask = candidatesFor(buckets, normalized, mask);
      }
      matches = [];
      for (let i = 0; mask && i < candidates.length; i++) {
        if (!(mask & (1 << i))) continue;
        const hit = candidates[i];
        if (terms ? containsAll(hit.text, terms) : hit.text.includes(normalized)) matches.push(hit);
      }
      previous = normalized;
      return matches.slice();
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = indexSettings;
  else root.indexSettings = indexSettings;
})(globalThis);
