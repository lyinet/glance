// All candidates come from live Wordbook cards. The groups supply matching
// hints when saved dictionary entries lack pronunciation, never new words.
(function (root) {
  'use strict';
  const { match } = root.GlanceWritingChecks || require('./writing-checks.js');
  const groups = rows => new Map(rows.flatMap(row => row.split(' ').map(word => [word, row])));
  const sounds = groups([
    'accept except', 'affect effect', 'advice advise', 'aloud allowed', 'bare bear', 'brake break',
    'buy by bye', 'cell sell', 'coarse course', 'complement compliment', 'dear deer', 'die dye',
    'fair fare', 'flour flower', 'for four', 'hear here', 'hole whole', 'hour our', 'knight night',
    'knew new', 'know no', 'mail male', 'meat meet', 'one won', 'pair pear pare', 'peace piece',
    'plain plane', 'principal principle', 'rain reign rein', 'read reed', 'right write rite',
    'road rode', 'role roll', 'sail sale', 'sea see', 'son sun', 'stair stare', 'stationary stationery',
    'steal steel', 'tail tale', 'their there they\'re', 'to too two', 'wait weight', 'way weigh',
    'weak week', 'wear where', 'weather whether', 'which witch', 'wood would', 'your you\'re',
  ]);
  const spellings = groups([
    'accept except', 'angle angel', 'principal principle', 'personal personnel', 'diary dairy',
    'conscious conscience', 'breath breathe', 'economic economical', 'later latter', 'cite site sight',
  ]);
  // In addition to the writing checker, suppress common irregular forms
  // one edit apart and regional spellings of the same word. Avoid broad
  // suffix stripping, which would also collapse unrelated pairs like win/wind.
  const variants = groups([
    'arise arose arisen', 'awake awoke awoken', 'bear bore borne born', 'beat beaten',
    'bend bent', 'bind bound', 'bite bit bitten', 'bleed bled', 'blow blew blown',
    'break broke broken', 'build built', 'burn burned burnt', 'catch caught', 'choose chose chosen',
    'cost costs', 'creep crept', 'deal dealt', 'dig dug', 'draw drew drawn', 'drive drove driven',
    'fall fell fallen', 'feed fed', 'fight fought', 'forget forgot forgotten', 'freeze froze frozen',
    'grow grew grown', 'hang hung hanged', 'hear heard', 'hide hid hidden', 'hold held',
    'keep kept', 'lay laid', 'lead led', 'learn learnt learned', 'lend lent', 'lose lost',
    'mean meant', 'pay paid', 'ride rode ridden', 'ring rang rung', 'rise rose risen',
    'sell sold', 'send sent', 'shake shook shaken', 'shine shone', 'shoot shot', 'show shown',
    'shrink shrank shrunk', 'sink sank sunk', 'slide slid', 'spend spent', 'spin spun',
    'spring sprang sprung', 'stand stood', 'steal stole stolen', 'stick stuck', 'sting stung',
    'strike struck', 'swing swung', 'tear tore torn', 'throw threw thrown', 'wake woke woken',
    'wear wore worn', 'win won', 'wind wound', 'goose geese', 'life lives', 'wife wives',
    'gray grey', 'color colour', 'favor favour', 'honor honour', 'flavor flavour', 'labor labour',
    'neighbor neighbour', 'behavior behaviour', 'center centre', 'meter metre', 'theater theatre',
    'defense defence', 'license licence', 'traveling travelling', 'traveled travelled',
    'analyze analyse', 'catalog catalogues catalogue', 'dialog dialogue', 'check cheque',
  ]);
  const fold = text => text.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
  const count = n => Number.isSafeInteger(n) && n >= 0;
  // English learning material for common pairs with no saved context.
  const examples = new Map([
    ['form', 'Please fill in this form.'], ['from', 'This letter is from my sister.'],
    ['adapt', 'Plants adapt to their surroundings.'], ['adopt', 'We plan to adopt a dog.'],
    ['quiet', 'Please keep the library quiet.'], ['quite', 'The walk was quite long.'],
    ['flour', 'Mix the flour with water.'], ['flower', 'A yellow flower opened today.'],
    ['desert', 'Very little rain falls in the desert.'], ['dessert', 'We had cake for dessert.'],
    ['affect', 'Noise can affect sleep.'], ['effect', 'The change had an immediate effect.'],
    ['right', 'Turn right at the next corner.'], ['write', 'Please write your name here.'],
    ['sea', 'Our house overlooks the sea.'], ['see', 'Can you see the moon?'],
    ['ship', 'The ship sailed into port.'], ['sheep', 'The sheep grazed in the field.'],
  ]);

  function context(target, other) {
    // Require a whole, uninflected token so each option can be inserted as printed.
    const token = /[\p{L}\p{M}\p{N}_]+(?:['’‑-][\p{L}\p{M}\p{N}_]+)*/gu;
    for (const line of [...target.examples, examples.get(target.key)]) {
      if (!line || line.length > 300 || line.includes('____')) continue;
      const tokens = [...line.matchAll(token)];
      if (tokens.length < 3 || tokens.some(t => fold(t[0]) === other.key)) continue;
      const hits = tokens.filter(t => fold(t[0]) === target.key);
      if (hits.length !== 1) continue;
      const [hit] = hits;
      return { sentence: line, blank: line.slice(0, hit.index) + '____' + line.slice(hit.index + hit[0].length) };
    }
    return null;
  }

  function card(entry) {
    if (typeof entry?.word !== 'string' || entry.archived || !count(entry.stage) || entry.stage >= 8 ||
        ![entry.added, entry.due, entry.reviews].every(count)) return;
    const key = fold(entry.word);
    if (key.length < 2 || key.length > 40 || !/^[a-z]+(?:'[a-z]+)?$/.test(key)) return;
    const definition = entry.definition?.trim() || '';
    const meaning = entry.gloss?.trim() || definition;
    const ipa = definition.split(/\r?\n/, 1)[0].match(/(?:^|\s)\/([^/\n]{1,64})\/$/)?.[1] || '';
    const lines = meaning.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (lines.length && (fold(lines[0]) === key || /\/[^/]+\/$/.test(lines[0]))) lines.shift();
    const clue = (lines[0] || '').replace(/^(?:【[语語]境】|[a-z/]{1,6}\.\s+)\s*/i, '').trim();
    const normalized = fold(clue).replace(/[\p{P}\s]/gu, '');
    if (!normalized || clue.length > 500) return;
    const { word, added, due, reviews } = entry;
    const sightings = (entry.sightings || []).map(s => s?.sentence).filter(s => typeof s === 'string').reverse();
    const linesAfterDefinition = definition.split(/\r?\n\s*\r?\n/).slice(1).join('\n').split(/\r?\n/);
    return { key, word, clue, normalized, ipa, examples: [...sightings, ...linesAfterDefinition],
      snapshot: { marker: { word, added, due, reviews }, meaning } };
  }

  // Approximate English spelling-to-sound rules supplement saved IPA.
  function soundKeys({ key, ipa }) {
    const keys = [];
    if (sounds.has(key)) keys.push('group:' + sounds.get(key));
    if (ipa) {
      const value = ipa.replace(/[.ˈˌː\s]/g, '').replace(/ɡ/g, 'g').replace(/ɪ/g, 'i').replace(/ʊ/g, 'u');
      if (value) keys.push('ipa:' + value);
    }
    const phonetic = key.replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/^wh/, 'w')
      .replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
      .replace(/ea|ee/g, 'i');
    if (phonetic.length >= 3) keys.push('sound:' + phonetic);
    return keys;
  }

  function shuffle(items, random) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function compatible(a, b) {
    if (!b || a.key === b.key || a.normalized === b.normalized) return false;
    if (variants.has(a.key) && variants.get(a.key) === variants.get(b.key)) return false;
    if (a.key.replace(/is(e[ds]?|ing)$/, 'iz$1') === b.key.replace(/is(e[ds]?|ing)$/, 'iz$1')) return false;
    if (match(a.key, b.key) || match(b.key, a.key)) return false;
    // Don't leak either option through a headword or an example in the clue.
    const mentions = new RegExp("\\b(?:" + a.key + '|' + b.key + ")\\b", 'i');
    return !mentions.test(fold(a.clue)) && !mentions.test(fold(b.clue));
  }

  function discover(entries, records = [], random = Math.random) {
    const words = new Map();
    for (const entry of entries) {
      const item = card(entry);
      if (item) words.set(item.key, item);
    }
    const cards = shuffle([...words.values()], random);
    const pending = [];
    for (const row of records) {
      const [a, b] = row.words.map(word => words.get(word));
      if (a && b && a.snapshot.marker.added === row.added[0] && b.snapshot.marker.added === row.added[1] &&
          compatible(a, b)) pending.push({ a, b, kind: row.kind, streak: row.streak });
    }
    const pairs = [], used = new Set();
    const free = c => c && !used.has(c);
    function pair(a, b, kind) {
      if (pairs.length >= 8 || !free(a) || !free(b) || !compatible(a, b)) return;
      pairs.push({ a, b, kind });
      used.add(a);
      used.add(b);
    }

    for (const { a, b, kind } of pending) pair(a, b, kind);
    // After phonetic matches, enumerate Damerau-Levenshtein distance one
    // by transposing, deleting or masking one letter, without an all-pairs scan.
    const bySound = new Map(), byShape = new Map();
    for (const item of cards) {
      for (const signature of soundKeys(item)) {
        const other = bySound.get(signature);
        if (free(other) && signature.startsWith('sound:') && item.ipa && other.ipa) continue;
        pair(item, other, 'sound');
        if (!free(item)) break;
        bySound.set(signature, item);
      }
      if (pairs.length === 8) break;
    }
    for (const item of cards) {
      const { key } = item;
      if (pairs.length === 8) break;
      if (!free(item) || key.length < 3) continue;
      const group = spellings.get(key);
      if (group) for (const word of group.split(' ')) pair(item, words.get(word), 'shape');
      for (let i = 0; i < key.length && free(item); i++) {
        const prefix = key.slice(0, i), suffix = key.slice(i + 1);
        if (suffix) pair(item, words.get(prefix + suffix[0] + key[i] + suffix.slice(1)), 'shape');
        if (key.length > 3) {
          pair(item, words.get(prefix + suffix), 'shape');
        }
        const mask = prefix + '*' + suffix;
        pair(item, byShape.get(mask), 'shape');
        if (free(item)) byShape.set(mask, item);
      }
      if (pairs.length === 8) break;
    }
    return { pairs, pending };
  }

  function findPairs(entries, random) { return discover(entries, [], random).pairs; }

  function recordFor(q, streak) {
    const cards = [q.target, q.other].sort((a, b) => a.key < b.key ? -1 : 1);
    return { words: cards.map(c => c.key), added: cards.map(c => c.snapshot.marker.added), kind: q.kind, streak };
  }

  function validRecord(row) {
    return Array.isArray(row?.words) && row.words.length === 2 && row.words[0] < row.words[1] &&
      row.words.every(w => typeof w === 'string' && /^[a-z']{2,40}$/.test(w)) &&
      Array.isArray(row.added) && row.added.length === 2 && row.added.every(count) &&
      ['shape', 'sound'].includes(row.kind) && count(row.streak) && row.streak < 3;
  }

  function grade(records, q, choice) {
    const right = choice === q.target;
    const row = recordFor(q, 0);
    const same = r => row.words.every((word, i) => r.words[i] === word && r.added[i] === row.added[i]);
    const prior = records.find(same);
    if (right && !prior) return { right, records, streak: null };
    row.streak = right ? prior.streak + 1 : 0;
    const updated = records.filter(r => !same(r));
    if (row.streak < 3) updated.unshift(row);
    return { right, records: updated, streak: row.streak };
  }

  function questions(pairs, random = Math.random) {
    return shuffle(pairs.flatMap(({ a, b, kind }) => [
      { target: a, other: b, kind }, { target: b, other: a, kind },
    ]), random).map(q => ({ ...q, options: shuffle([q.target, q.other], random) }));
  }

  // Highlight only the changed span, including a transposition or an insertion.
  function contrast(word, other) {
    let start = 0, end = 0;
    while (start < word.length && word[start] === other[start]) start++;
    while (end < Math.min(word.length, other.length) - start && word.at(-1 - end) === other.at(-1 - end)) end++;
    return [word.slice(0, start), word.slice(start, word.length - end), word.slice(word.length - end)];
  }

  const api = { findPairs, discover, questions, contrast, context, grade, validRecord };
  if (typeof module !== 'undefined') module.exports = api;
  else root.GlanceConfusionPairs = api;
})(globalThis);
