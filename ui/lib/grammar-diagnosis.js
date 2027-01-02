// Narrow, local English patterns. Every finding refers to the unchanged source.
(function (root) {
  'use strict';
  const limit = 1000;
  const types = {
    agreement: ['grammarAgreement', 'clinicAgreementWhy'],
    past: ['clinicPast', 'clinicPastWhy'],
    bare: ['clinicBare', 'clinicBareWhy'],
    perfect: ['clinicPerfect', 'clinicPerfectWhy'],
    article: ['grammarArticles', 'clinicArticleWhy'],
    time: ['clinicTime', 'clinicTimeWhy'],
    phrase: ['clinicPhrase', 'clinicPhraseWhy'],
    plural: ['clinicPlural', 'clinicPluralWhy'],
    comparison: ['clinicComparison', 'clinicComparisonWhy'],
  };
  const words = list => new Set(list.split(' '));
  const subjects = words('i you he she it we they');
  const singular = words('he she it');
  const pluralSubjects = words('children people students boys girls friends parents dogs cats books cars teachers');
  const singularSubjects = words('child student boy girl friend dog cat book car teacher brother sister mother father');
  const auxiliaries = words("can cannot can't could couldn't would wouldn't should shouldn't will won't may might must mustn't shall");
  const doForms = words("do does did don't doesn't didn't");
  const haveForms = words("has have had hasn't haven't hadn't");
  const adverbs = words('always often usually sometimes never already just really not');
  const verbs = new Map();
  function verb(base, third, past, participle = past) {
    const forms = { base, third, past, participle };
    for (const form of [base, third, past, participle]) verbs.set(form, forms);
  }
  for (const base of words('play work live like love walk talk watch wash study try carry finish enjoy visit start want need ask help look listen dance cook learn open close use arrive travel call clean wait paint stay rain snow practice')) {
    const stem = base.replace(/([^aeiou])y$/, '$1i');
    const third = stem !== base || /(?:sh|ch)$/.test(base) ? stem + 'es' : base + 's';
    verb(base, third, stem + (stem.endsWith('e') ? 'd' : 'ed'));
  }
  for (const forms of [
    'go goes went gone', 'have has had', 'do does did done', 'eat eats ate eaten', 'see sees saw seen',
    'come comes came come', 'take takes took taken', 'get gets got', 'make makes made', 'read reads read',
    'write writes wrote written', 'speak speaks spoke spoken', 'run runs ran run', 'swim swims swam swum',
    'sing sings sang sung', 'drink drinks drank drunk', 'buy buys bought', 'give gives gave given',
    'know knows knew known', 'think thinks thought', 'say says said', 'teach teaches taught',
    'find finds found', 'bring brings brought', 'meet meets met', 'leave leaves left', 'sleep sleeps slept',
    'drive drives drove driven', 'fly flies flew flown', 'feel feels felt', 'understand understands understood',
    'tell tells told', 'send sends sent', 'ride rides rode ridden', 'break breaks broke broken',
  ]) verb(...forms.split(' '));

  const nounForms = new Map(Object.entries({
    child: 'children', childs: 'children', man: 'men', woman: 'women', tooth: 'teeth', foot: 'feet',
    mouse: 'mice', book: 'books', cat: 'cats', dog: 'dogs', apple: 'apples', car: 'cars', day: 'days',
    year: 'years', week: 'weeks', month: 'months', hour: 'hours', person: 'people', student: 'students',
    friend: 'friends', sister: 'sisters', brother: 'brothers', pen: 'pens', box: 'boxes', city: 'cities',
  }));
  const quantities = words('two three four five six seven eight nine ten many several both few');
  const nounEnds = words('and or but in on at for of from to with are were have ago yesterday today');
  const weekdays = words('monday tuesday wednesday thursday friday saturday sunday');
  const phrases = new Map([
    ['interested', ['in', 'on', 'at', 'about']], ['afraid', ['of', 'from', 'about']],
    ['depend', ['on', 'of', 'from']], ['depends', ['on', 'of', 'from']],
    ['proud', ['of', 'for']], ['similar', ['to', 'with']], ['responsible', ['for', 'of']],
  ]);
  const comparisons = words('better worse faster slower taller shorter bigger smaller easier harder stronger cheaper older younger');
  const superlatives = words('best worst fastest slowest tallest shortest biggest smallest easiest hardest strongest cheapest oldest youngest');

  function article(raw) {
    if (!raw || !/^[a-z]+$/i.test(raw)) return;
    const word = raw.toLowerCase();
    if (/^(?:herb|historic|homage|either)/.test(word)) return; // Pronunciation varies.
    if (/^[A-Z]{2,}$/.test(raw)) {
      if (!/^(?:MRI|MBA|FBI|HTML|URL|USB|EU|ID|IT|AI|TV|DVD|USA|UK|UN)$/.test(raw)) return;
      return /^[AEFHILMNORSX]/.test(raw) ? 'an' : 'a';
    }
    if (/^(?:hour|honest|honou?r|heir)/.test(word)) return 'an';
    if (/^(?:uni(?:vers|t|on|form|que|corn|lat)|use|usual|user|euro|ewe|one$|once$)/.test(word)) return 'a';
    return /^[aeiou]/.test(word) ? 'an' : 'a';
  }

  function matchCase(text, replacement) {
    if (text.length > 1 && text === text.toUpperCase()) return replacement.toUpperCase();
    return /^[A-Z]/.test(text) ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
  }

  function diagnose(text) {
    if (typeof text !== 'string' || text.length > limit) throw new RangeError('clinicLength');
    const tokens = Array.from(text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*|[^\s]/gu), m => ({
      raw: m[0], start: m.index, end: m.index + m[0].length, key: m[0].toLowerCase().replaceAll('’', "'"),
    }));
    const at = i => tokens[i]?.key || '';
    const found = new Map();
    function suggest(type, i, fix, last = i) {
      if (!fix || found.has(i) || (at(i) === fix && i === last)) return;
      const { start } = tokens[i], { end } = tokens[last];
      const original = text.slice(start, end);
      const replacement = matchCase(original, original.includes('’') ? fix.replace("'", '’') : fix);
      if (replacement !== original) found.set(i, { type, start, end, original, replacement });
    }

    function pastTime(i, j) {
      const before = at(i - 1) === ',' ? i - 2 : i - 1;
      if (at(before) === 'yesterday' || (at(before - 1) === 'last' &&
          /^(night|week|month|year)$/.test(at(before)))) return true;
      for (let k = j + 1; k <= j + 8; k++) {
        const key = at(k);
        if (!/^[a-z0-9]+$/.test(key) || subjects.has(key) || /^(and|but|or|that|when|because|if)$/.test(key)) break;
        if (key === 'yesterday' || key === 'ago' || key === 'last' && /^(night|week|month|year)$/.test(at(k + 1))) return true;
      }
      return false;
    }

    function checkSubject(i) {
      const s = at(i);
      const noun = pluralSubjects.has(s) || singularSubjects.has(s);
      if (!subjects.has(s) && !noun) return;
      // In questions the auxiliary carries agreement, not the main verb.
      if (auxiliaries.has(at(i - 1)) || doForms.has(at(i - 1)) || haveForms.has(at(i - 1))) return;
      if (['and', 'or', 'nor'].includes(at(i - 1)) && (subjects.has(at(i - 2)) ||
          singularSubjects.has(at(i - 2)) || /^[A-Z]/.test(tokens[i - 2]?.raw || ''))) return;
      if (noun && i && !/^(?:the|my|your|our|his|her|their|a|an|each|this|that|these|those|[.!?])$/.test(at(i - 1))) return;
      const third = singular.has(s) || singularSubjects.has(s);
      const j = i + (adverbs.has(at(i + 1)) ? 2 : 1);
      const v = at(j);
      if (['am', 'is', 'are'].includes(v)) {
        suggest('agreement', j, third ? 'is' : s === 'i' ? 'am' : 'are');
      } else if (['was', 'were'].includes(v)) {
        if (v === 'were' && ['if', 'wish', 'though', 'suppose'].includes(at(i - 1))) return;
        suggest('agreement', j, third || s === 'i' ? 'was' : 'were');
      } else if (["isn't", "aren't", "wasn't", "weren't", "don't", "doesn't", "hasn't", "haven't"].includes(v)) {
        if (s === 'i' && ["isn't", "aren't"].includes(v)) return;
        const pair = v.startsWith('d') ? ["doesn't", "don't"] : v.startsWith('h') ? ["hasn't", "haven't"]
          : v.startsWith('w') ? ["wasn't", "weren't"] : ["isn't", "aren't"];
        suggest('agreement', j, pair[third || s === 'i' && v.startsWith('w') ? 0 : 1]);
      } else {
        const forms = verbs.get(v);
        if (!forms || v !== forms.base && v !== forms.third) return;
        if (noun && !['has', 'have', 'does', 'do'].includes(v)) return;
        if (['suggest', 'insist', 'demand', 'that', 'if'].includes(at(i - 1)) && third && v === forms.base) return;
        if (pastTime(i, j) && !doForms.has(v) && !haveForms.has(v)) suggest('past', j, forms.past);
        else if (v !== forms.past) suggest('agreement', j, third ? forms.third : forms.base);
      }
    }

    for (let i = 0; i < tokens.length; i++) {
      const w = at(i), next = at(i + 1), prev = at(i - 1);
      checkSubject(i);
      if (w === 'a' || w === 'an') {
        if (!(tokens[i].raw === 'A' && ['is', 'was', 'and', 'or'].includes(next))) {
          suggest('article', i, article(tokens[i + 1]?.raw));
        }
      }
      if (auxiliaries.has(w) || doForms.has(w) || haveForms.has(w)) {
        let j = i + 1;
        if (subjects.has(at(j))) {
          if (w === 'do' || w === 'does' || w === 'have' || w === 'has') {
            const pair = doForms.has(w) ? ['does', 'do'] : ['has', 'have'];
            suggest('agreement', i, pair[singular.has(at(j)) ? 0 : 1]);
          }
          j++;
        }
        if (adverbs.has(at(j))) j++;
        const form = verbs.get(at(j));
        if (form && haveForms.has(w)) {
          if (at(j) === form.past && form.past !== form.participle) suggest('perfect', j, form.participle);
        } else if (form && (at(j) === form.third || at(j) === form.past || at(j) === form.participle)) {
          suggest('bare', j, form.base);
        } else if (auxiliaries.has(w) && ['is', 'am', 'are', 'was', 'were'].includes(at(j))) {
          suggest('bare', j, 'be');
        }
      }
      if (['at', 'on', 'in'].includes(w)) {
        if (weekdays.has(next)) suggest('time', i, 'on');
        if (['noon', 'midnight'].includes(next)) suggest('time', i, 'at');
      }
      const phrase = phrases.get(prev);
      if (phrase && phrase.slice(1).includes(w)) {
        suggest('phrase', i, phrase[0]);
      }
      // A following plural predicate can close the noun phrase ("two
      // children play"). Leave noun modifiers such as "two book clubs" alone.
      const after = at(i + 2);
      if ((quantities.has(w) || /^\d+$/.test(w) && Number(w) !== 1) && nounForms.has(next) &&
          (!/^[a-z0-9]/.test(after) || nounEnds.has(after) || verbs.get(after)?.base === after) && after !== '-') {
        suggest('plural', i + 1, nounForms.get(next));
      }
      if (w === 'more' && comparisons.has(next) || w === 'most' && superlatives.has(next)) {
        suggest('comparison', i, next, i + 1);
      }
    }
    return [...found.values()].sort((a, b) => a.start - b.start);
  }

  function correct(text, findings, blank = null) {
    let result = '', offset = 0;
    for (const item of findings) {
      if (item.start < offset || text.slice(item.start, item.end) !== item.original) throw new Error('Stale diagnosis');
      result += text.slice(offset, item.start) + (item === blank ? '___' : item.replacement);
      offset = item.end;
    }
    return result + text.slice(offset);
  }

  const api = { limit, types, diagnose, correct };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceDiagnosis = api;
})(globalThis);
