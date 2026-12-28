// Only static message names and product aliases enter the index. Never scrape
// a settings row: it can contain editable fields and live diagnostic output.
(function (root) {
  const normalize = text => text.normalize('NFKC').toLowerCase();

  function indexSettings(rows, messages) {
    const index = Array.from(rows, row => {
      const keys = row.getAttribute('data-setting').split(/\s+/);
      const aliases = row.getAttribute('data-setting-aliases') || '';
      const text = normalize(keys.flatMap(key => messages[key]).join(' ') + ' ' + aliases);
      return { row, group: keys[0], text };
    });
    return query => {
      const normalized = normalize(query).trim();
      if (!normalized) return index.slice();
      const terms = normalized.split(/\s+/);
      if (terms.length === 1) {
        const term = terms[0];
        return index.filter(({ text }) => text.includes(term));
      }
      return index.filter(({ text }) => terms.every(term => text.includes(term)));
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = indexSettings;
  else root.indexSettings = indexSettings;
})(globalThis);
