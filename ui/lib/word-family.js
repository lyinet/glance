(function (root) {
  'use strict';
  const { roots, analyze } = root.GlanceRootAnalysis || require('./root-analysis.js');
  const messages = root.GlanceMessages || require('./messages.js');
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const now = () => Math.floor(Date.now() / 1000);

  // Links describe teaching steps, including spelling changes. Only use a
  // parent if it belongs to the selected root (e.g. audiovisual has two).
  const parents = new Map();
  for (const [parent, children] of Object.entries({
    transport: 'transporter transportable transportation', import: 'importer importation',
    export: 'exporter exportation', support: 'supporter', report: 'reporter',
    inspect: 'inspection inspector', respect: 'respectful disrespect', disrespect: 'disrespectful',
    prospect: 'prospective', retrospect: 'retrospective', dictate: 'dictation dictator',
    diction: 'dictionary', predict: 'prediction predictable predictor', predictable: 'unpredictable',
    contradict: 'contradiction', describe: 'description descriptive', inscribe: 'inscription',
    prescribe: 'prescription', subscribe: 'subscriber subscription', transcribe: 'transcript transcription',
    script: 'postscript', attract: 'attraction attractive', distract: 'distraction',
    contract: 'contraction contractor', extract: 'extraction', subtract: 'subtraction',
    structure: 'structural restructure', construct: 'construction constructive reconstruct',
    reconstruct: 'reconstruction', instruct: 'instruction instructor', formal: 'informal',
    inform: 'information', reform: 'reformer', transform: 'transformation',
    photograph: 'photographer photography', biography: 'biographical autobiography',
    phone: 'telephone microphone headphone earphone smartphone',
    biology: 'biologist biological microbiology', eject: 'ejection', inject: 'injection',
    reject: 'rejection', project: 'projection projector', object: 'objection',
    vision: 'television', visible: 'invisible visibility', visual: 'visualize audiovisual',
    visit: 'visitor', revise: 'revision', supervise: 'supervisor', audible: 'inaudible',
    audio: 'audiovisual', audit: 'auditor', credible: 'incredible credibility',
    credit: 'creditor discredit', active: 'activity inactive', react: 'reaction',
    interact: 'interaction interactive', playful: 'playfully', replay: 'replayable',
    readable: 'unreadable', rewrite: 'rewriting', handwrite: 'handwriting', rebuild: 'rebuilding',
    helpful: 'helpfully helpfulness unhelpful', helpless: 'helplessness', unkind: 'unkindly unkindness',
    unhappy: 'unhappiness unhappily', movable: 'immovable', remove: 'removable', careful: 'carefully',
    careless: 'carelessly carelessness', useful: 'usefulness', reuse: 'reusable', hopeful: 'hopefully',
    hopeless: 'hopelessness', review: 'reviewer', interview: 'interviewer', workable: 'unworkable',
  })) {
    for (const word of children.split(' ')) {
      if (!parents.has(word)) parents.set(word, []);
      parents.get(word).push(parent);
    }
  }

  function buildFamilies(entries) {
    const families = new Map(roots.map(({ id, meaning }) =>
      [id, { id, meaning, nodes: new Map(), branches: [] }]));
    const cards = new Map();
    function add(word, analysis, base = word) {
      const name = base[0].toUpperCase() + base.slice(1);
      const card = { word, base, split: analysis.split, gloss: 'familyGloss' + name,
        example: 'familyExample' + name, entry: null };
      cards.set(word, card);
      for (const id of analysis.ids) {
        families.get(id).nodes.set(word, { card, children: [] });
      }
      return card;
    }
    for (const item of roots) {
      for (const split of item.words) {
        const word = split.replaceAll('+', '');
        add(word, analyze(word));
      }
    }
    for (const entry of entries) {
      const word = entry.word.trim().toLowerCase();
      if (!/^[a-z]+$/.test(word)) continue;
      let card = cards.get(word);
      if (!card) {
        // Only add inflections the shared analyzer can trace to a listed word.
        const result = analyze(word);
        if (!result) continue;
        const base = result.split.slice(0, result.split.lastIndexOf('+')).replaceAll('+', '');
        card = add(word, result, base);
      }
      if (!card.entry || card.entry.archived) card.entry = entry;
    }
    for (const { nodes, id, branches } of families.values()) {
      for (const [word, node] of nodes) {
        const parent = node.card.base !== word ? node.card.base :
          parents.get(word)?.find(name => nodes.has(name)) ?? id;
        const siblings = parent !== word && nodes.has(parent) ? nodes.get(parent).children : branches;
        siblings.push(node);
      }
    }
    return [...families.values()];
  }

  function status(card) {
    const e = card.entry;
    if (card.changed) return 'storyChanged';
    if (!e) return 'familyNew';
    if (e.archived) return 'archived';
    if (e.stage >= 8) return 'mastered';
    if (![e.stage, e.due, e.added, e.reviews].every(valid)) return 'storyChanged';
    return e.due <= now() ? 'storyDue' : 'learning';
  }

  function eligible(card) {
    const key = status(card);
    return key === 'familyNew' || key === 'learning';
  }

  // Saving and making a card due are separate native writes. Retain the
  // first receipt so a retry can finish scheduling without another insert.
  async function enqueue(card, { invoke, msg, rememberWord, refresh, current }) {
    if (!eligible(card)) return;
    const { word } = card;
    if (!card.entry) {
      const result = await invoke('add_reading_word', {
        word, definition: msg(card.gloss), sentence: messages[card.example][0],
      });
      if (result?.entry?.word !== word || typeof result.added !== 'boolean') throw new Error();
      rememberWord(word);
      if (!current()) return;
      card.entry = result.entry;
      // A collision returns the other writer's latest marker. Using it
      // would bypass the snapshot check and could undo a recent review.
      if (!result.added) throw 'writingChanged';
      if (status(card) === 'storyDue') return;
      if (!eligible(card)) throw 'writingChanged';
    }
    const { added, due, reviews } = card.entry;
    const saved = await invoke('queue_writing_miss', { marker: { word: card.entry.word, added, due, reviews } });
    if (saved?.word !== card.entry.word || saved.added !== added || saved.reviews !== reviews ||
        !valid(saved.due) || saved.due > due || saved.due > now()) throw new Error();
    card.entry.due = saved.due;
    refresh();
  }

  const api = { buildFamilies, status, eligible, enqueue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceWordFamily = api;
})(globalThis);
