// Conservative English surface checks. No dictionary downloads or grammar scoring.
(function (root) {
  'use strict';
  const { clozeForms } = root.GlanceHelpers || require('./helpers.js');
  const normalize = text => text.toLowerCase().replace(/’/g, "'").replace(/‑/g, '-').trim().replace(/\s+/g, ' ');
  const token = /[\p{L}\p{M}\p{N}_]+(?:['’‑-][\p{L}\p{M}\p{N}_]+)*/gu;
  const families = new Map();
  for (const group of [
    'be am is are was were been being', 'do does doing did done', 'have has having had',
    'go goes going went gone', 'run runs ran running', 'eat eats ate eaten eating',
    'see sees saw seen seeing', 'write writes writing wrote written', 'speak speaks spoke spoken speaking',
    'take takes taking took taken', 'give gives giving gave given', 'make makes making made',
    'come comes coming came', 'know knows knowing knew known', 'think thinks thinking thought',
    'buy buys buying bought', 'teach teaches teaching taught', 'bring brings bringing brought',
    'find finds finding found', 'read reads reading', 'say says saying said', 'tell tells telling told',
    'get gets getting got gotten', 'drink drinks drinking drank drunk', 'sing sings singing sang sung',
    'begin begins beginning began begun', 'fly flies flying flew flown', 'try tries trying tried',
    'swim swims swimming swam swum', 'sit sits sitting sat', 'meet meets meeting met',
    'feel feels feeling felt', 'leave leaves leaving left', 'sleep sleeps sleeping slept',
    'child children', 'person people', 'man men', 'woman women', 'mouse mice', 'foot feet',
    'tooth teeth', 'good better best', 'bad worse worst', 'big bigger biggest', 'happy happier happiest',
  ]) {
    const forms = group.split(' ');
    for (const form of forms) families.set(form, forms);
  }

  function inflections(base) {
    if (families.has(base)) return families.get(base);
    const y = /[^aeiou]y$/.test(base);
    const s = y ? base.slice(0, -1) + 'ies' : base + (/(?:[sxz]|[cs]h)$/.test(base) ? 'es' : 's');
    // Prefer → preferred, but the unstressed ending in offer → offered keeps one r.
    const double = /^(?:[^aeiou]*[aeiou][bdgklmnprst]|.*(?:fer|mit|cur))$/.test(base) && !base.endsWith('ffer');
    const stem = double ? base + base.at(-1) : base;
    const past = y ? base.slice(0, -1) + 'ied' : /e$/.test(base) ? base + 'd' : stem + 'ed';
    const ing = /ie$/.test(base) ? base.slice(0, -2) + 'ying' : stem.replace(/([^ei])e$/, '$1') + 'ing';
    return [base, s, past, ing];
  }

  function formsFor(target) {
    const forms = new Set(inflections(target));
    if (!families.has(target)) {
      // A saved surface such as "studied" may itself be inflected. Require
      // that generating it from a proposed root gives exactly the same word.
      for (const base of clozeForms(target)) {
        if (base === target) continue;
        const family = inflections(base);
        if (family.includes(target)) for (const form of family) forms.add(form);
      }
    }
    return forms;
  }

  function match(sentence, word) {
    const target = normalize(word);
    if (!target) return '';
    const parts = target.split(' ');
    const forms = formsFor(parts[0]);
    const tokens = Array.from(sentence.matchAll(token));
    let fallback = '';
    for (let i = 0; i + parts.length <= tokens.length; i++) {
      const last = tokens[i + parts.length - 1];
      const text = sentence.slice(tokens[i].index, last.index + last[0].length);
      const surface = normalize(text);
      if (surface === target) return text;
      const [head, ...rest] = surface.replace(/'s$/, '').split(' ');
      if (forms.has(head) && rest.join(' ') === parts.slice(1).join(' ')) fallback ||= text;
    }
    return fallback;
  }

  const typos = new Map(Object.entries({
    teh: 'the', thier: 'their', recieve: 'receive', wierd: 'weird', freind: 'friend',
    seperate: 'separate', becuase: 'because', becouse: 'because', alot: 'a lot',
    definately: 'definitely', tommorow: 'tomorrow', adn: 'and', wiht: 'with',
    langauge: 'language', beleive: 'believe', dont: "don't", cantt: "can't",
    writting: 'writing', runing: 'running', gose: 'goes', goed: 'went', runned: 'ran',
  }));

  function check(word, sentence) {
    const text = sentence.trim();
    const words = (text.match(token) || []).filter(t => /[a-z]/i.test(t));
    const form = match(text, word);
    const issues = new Set();
    for (const raw of words) {
      const lower = normalize(raw);
      if (typos.has(lower)) issues.add(raw + ' → ' + typos.get(lower));
      else if (/([a-z])\1\1/.test(lower)) issues.add(raw);
    }
    const count = words.length;
    return {
      form, count, length: count >= 5 && count <= 30,
      capital: /^[\s"'“‘([{]*[A-Z]/.test(text),
      punctuation: /[.!?]["'”’)\]}]*$/u.test(text),
      spelling: [...issues].slice(0, 5),
    };
  }

  function targets(entries, items) {
    const active = new Map();
    for (const entry of entries) {
      if (!entry || entry.archived || entry.stage >= 8 || typeof entry.word !== 'string' ||
          !/^[a-z]+(?:[’'‑ -][a-z]+)*$/i.test(entry.word)) continue;
      active.set(entry.word, entry);
    }
    return { book: [...active.values()], today: items.map(item => active.get(item.word)).filter(Boolean) };
  }

  const api = { match, check, targets };
  if (typeof module !== 'undefined') module.exports = api;
  else root.GlanceWritingChecks = api;
})(globalThis);
