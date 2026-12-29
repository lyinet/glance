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
  const pairSlots = 2048;
  const asciiSlots = 128;
  const nonAsciiSlots = 1024;
  const singleSlots = asciiSlots + nonAsciiSlots;
  const { clz32 } = Math;

  function singleKey(code) {
    // ASCII keeps its own slots. All other units share slots by their low ten bits.
    const offset = (code >= asciiSlots) * asciiSlots;
    return pairSlots + offset + (code & (nonAsciiSlots - 1));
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
    const buckets = new Int32Array(pairSlots + singleSlots);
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
      const bit = 1 << index.length;
      // The separator before the aliases guarantees at least one code unit.
      let previousCode = text.charCodeAt(0);
      buckets[singleKey(previousCode)] |= bit;
      for (let i = 1; i < text.length; i++) {
        const code = text.charCodeAt(i);
        buckets[singleKey(code)] |= bit;
        buckets[pairKey(previousCode, code)] |= bit;
        previousCode = code;
      }
      texts.push(text);
      index.push(makeEntry(row, keys[0], text));
    }
    // Candidate bits can collide across blocks. Keep verified hits separate
    // per block. Queries return independent arrays of stable entries so the
    // settings view can track visibility on each entry across input events.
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
      // Use the pair index for the second code unit. After that, narrow
      // the previous matches only if the normalized prefix still holds.
      const same = normalized === previous;
      const reuse = same || (previous.length > 1 && normalized.startsWith(previous));
      // A prefix extension cannot change the completed terms. Recheck the
      // last term and anything appended to it, including new words.
      if (!reuse) lastTermStart = 0;
      const pending = lastTermStart ? normalized.slice(lastTermStart) : normalized;
      const terms = !simpleWord && /\s/.test(pending) ? pending.split(/\s+/) : null;
      if (terms) lastTermStart = normalized.length - terms[terms.length - 1].length;
      let mask = -1;
      if (!reuse) {
        if (terms) {
          for (const term of terms) {
            mask = candidatesFor(buckets, term, mask);
            if (!mask) break;
          }
        } else mask = candidatesFor(buckets, normalized, mask);
      }
      // Only a previous verified result or a single ASCII character on
      // unshared row bits can skip the substring check.
      const exact = same || (index.length <= 32 && normalized.length === 1
        && normalized.charCodeAt(0) < asciiSlots);
      const next = [];
      for (let base = 0; base < index.length; base += 32) {
        const block = base >>> 5;
        let hits = 0;
        for (let bits = reuse ? verified[block] : mask; bits; bits &= bits - 1) {
          const bit = bits & -bits;
          const i = base + 31 - clz32(bit);
          if (i >= index.length) break;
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
