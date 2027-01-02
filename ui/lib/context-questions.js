// Build a round entirely from the Wordbook snapshot. Only the schedule marker
// is needed later if the learner explicitly queues a missed word.
(function (root) {
  'use strict';
  const { cloze } = root.GlanceHelpers || require('./helpers.js');
  const { match } = root.GlanceWritingChecks || require('./writing-checks.js');
  const { fold, gloss, shuffle } = root.GlanceQuizTools || require('./quiz-tools.js');
  const roundLimit = 10, levelUp = 3;
  const pos = /^(n|noun|v|verb|vt|vi|adj|adjective|adv|adverb|prep|pron|conj|interj|det|num|名词|名詞|动词|動詞|形容词|形容詞|副词|副詞)[.．:：\s]+/i;
  const aliases = {
    noun: 'n', verb: 'v', vt: 'v', vi: 'v', adjective: 'adj', adverb: 'adv',
    名词: 'n', 名詞: 'n', 动词: 'v', 動詞: 'v', 形容词: 'adj', 形容詞: 'adj', 副词: 'adv', 副詞: 'adv',
  };
  const clean = value => typeof value === 'string' ? value.trim() : '';

  function describe(entry) {
    const word = fold(entry.word).replace(/’/g, "'").replace(/‑/g, '-');
    const [header, ...examples] = clean(entry.definition).split(/\r?\n\s*\r?\n/);
    const lines = [clean(entry.gloss), header].flatMap(text => text.split(/\r?\n/)).map(clean);
    // Native glosses often omit the part of speech carried in the dictionary.
    const tag = lines.map(line => line.match(pos)?.[1]).find(Boolean)?.toLowerCase();
    for (const line of lines) {
      const label = gloss(line.replace(/^(?:【[语語]境】|\[[语語]境\])[:：\s]*/, '').replace(pos, ''), word);
      if (!/\p{Script=Han}/u.test(label) || /[a-z]/i.test(label) || label.length > 100) continue;
      // Split before stripping punctuation so 提灯／灯笼 still overlaps 灯笼.
      const senses = label.normalize('NFKC').split(/[;,、/]/)
        .map(part => part.replace(/[\p{P}\s]/gu, '')).filter(Boolean);
      return { word, entry, label, senses, size: senses.join('').length, tag: aliases[tag] || tag, examples };
    }
  }

  function example({ entry, examples }) {
    const sightings = Array.isArray(entry.sightings) ? entry.sightings : [];
    const sources = [...sightings].reverse().map(item => clean(item?.sentence)).concat(examples);
    for (const source of sources) {
      for (const line of source.split(/\r?\n/)) {
        const sentence = line.trim();
        if (!sentence || sentence.length > 500 || /[\p{Script=Han}💡]/u.test(sentence)) continue;
        // Writing recognizes irregular forms and phrases. Echo's cloze keeps
        // punctuation and original offsets, including repeated occurrences.
        let masked = sentence, initial = '';
        while (true) {
          const surface = match(masked, entry.word);
          if (!surface) break;
          const parts = cloze(masked, surface);
          if (!parts) break;
          initial ||= surface[0].toUpperCase();
          masked = parts[0] + '____' + parts[2];
        }
        if (initial && /[a-z]/i.test(masked)) return { sentence, masked, initial };
      }
    }
  }

  function distractors(target, pool) {
    const ranked = pool.filter(other => other.word !== target.word)
      .map(other => ({
        other,
        priority: !target.tag || target.tag === other.tag ? 0 : other.tag ? 2 : 1,
        gap: Math.abs(target.size - other.size),
      }))
      .sort((a, b) => a.priority - b.priority || a.gap - b.gap);
    const seen = new Set(target.senses), options = [];
    let cutoff;
    for (const { other, priority, gap } of ranked) {
      // Allow some variation in length at the easier level. When we need
      // a fallback POS, keep every closer match in the three available slots.
      if (options.length >= 3 && (priority !== 0 || gap > cutoff || options.length === 6)) break;
      // A shared sense can make two otherwise different options correct.
      if (other.senses.some(sense => seen.has(sense))) continue;
      other.senses.forEach(sense => seen.add(sense));
      options.push(other.label);
      if (options.length === 3) cutoff = gap + 2;
    }
    return options;
  }

  function create(entries, random = Math.random) {
    const pool = [], words = new Set(), targets = [];
    for (const entry of entries) {
      if (entry?.archived || !/^[a-z]+(?:[’'‑ -][a-z]+)*$/i.test(clean(entry?.word))) continue;
      const item = describe(entry);
      if (!item || words.has(item.word)) continue;
      words.add(item.word);
      pool.push(item);
    }
    if (new Set(pool.map(item => item.senses.join(';'))).size < 4) return [];
    for (const item of shuffle(pool, random)) {
      const { word, added, due, reviews, stage } = item.entry;
      if (stage >= 8 || ![added, due, reviews].every(n => Number.isSafeInteger(n) && n >= 0)) continue;
      const quote = example(item);
      if (!quote) continue;
      const alternatives = distractors(item, pool);
      if (alternatives.length < 3) continue;
      targets.push({ ...quote, marker: { word, added, due, reviews }, meaning: item.label, alternatives });
      if (targets.length === roundLimit) break;
    }
    return targets;
  }

  // Choose only when the card is shown. The previous answer determines
  // whether to sample nearby distractors or take the three closest ones.
  function question(target, streak, random = Math.random) {
    const hard = streak >= levelUp;
    const options = hard ? target.alternatives : shuffle([...target.alternatives], random);
    const choices = shuffle([target.meaning, ...options.slice(0, 3)], random);
    return { ...target, hard, choices, expected: choices.indexOf(target.meaning) };
  }

  const api = { create, question, levelUp, roundLimit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceContextQuestions = api;
})(globalThis);
