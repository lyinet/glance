// Only static message names and product aliases enter the index. Never scrape
// a settings row: it can contain editable fields and live diagnostic output.
(function (root) {
  const normalize = text => text.normalize('NFKC').toLowerCase();

  function indexSettings(rows, messages) {
    const index = Array.from(rows, row => {
      const keys = row.getAttribute('data-setting').split(/\s+/);
      const aliases = row.getAttribute('data-setting-aliases') || '';
      const text = normalize(keys.map(key => messages[key]?.join(' ')).join(' ') + ' ' + aliases);
      return { row, group: keys[0], text };
    });
    let previous = '';
    let matches = index;
    return query => {
      const normalized = normalize(query).trim();
      if (normalized === previous) return matches.slice();
      // Only extending the normalized prefix guarantees a subset. Backspace,
      // replacement and composition can all bring previously hidden rows back.
      const candidates = normalized.startsWith(previous) ? matches : index;
      if (!normalized) {
        matches = index;
      } else if (!/\s/.test(normalized)) {
        matches = candidates.filter(({ text }) => text.includes(normalized));
      } else {
        const terms = normalized.split(/\s+/);
        matches = candidates.filter(({ text }) => {
          for (const term of terms) if (!text.includes(term)) return false;
          return true;
        });
      }
      previous = normalized;
      return matches.slice();
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = indexSettings;
  else root.indexSettings = indexSettings;
})(globalThis);
