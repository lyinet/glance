// Only static message names and product aliases enter the index. Never scrape
// a settings row: it can contain editable fields and live diagnostic output.
(function (root) {
  const normalize = text => text.normalize('NFKC').toLowerCase();

  // A missing a–z letter rules out a row. Order, repeated letters and all
  // other characters still go through exact substring matching.
  function letterMask(text) {
    let mask = 0;
    for (let i = 0; i < text.length; i++) {
      const bit = text.charCodeAt(i) - 97;
      if (bit >= 0 && bit < 26) mask |= 1 << bit;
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
    const masks = [];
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
      const text = normalize(labels + aliases);
      index.push({ row, group: keys[0], text });
      masks.push(letterMask(text));
    }
    let previous = '';
    let matches = index;
    return query => {
      const normalized = normalize(query).trim();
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
      // Masks use full index positions. A narrowed list is already cheap to scan.
      const required = extending ? 0 : letterMask(normalized);
      const terms = /\s/.test(normalized) ? normalized.split(/\s+/) : null;
      matches = [];
      for (let i = 0; i < candidates.length; i++) {
        if (required && (masks[i] & required) !== required) continue;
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
