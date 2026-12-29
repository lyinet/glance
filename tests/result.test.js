const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush, read } = require('./ui-harness.js');
const { wordTokens } = require('../ui/lib/helpers.js');

async function setup(overrides = {}, ui_lang = 'en', scripts) {
  const main = await start('index', { ui_lang }, { retranslate: () => 2, ...overrides }, undefined, scripts);
  const emit = (kind, text, id = 1, extra) =>
    main.emit('glance', { kind, text, id, mode: 'translate', ...extra });
  const result = main.id('result'), source = main.id('source-view');
  const position = () => [result.scrollTop, (source.hidden ? main.id('lookup-view') : source).scrollTop];
  return { ...main, emit, result, source, position, tr: main.id('translation') };
}

// Keep the mock DOM's class and text setters active while counting intermediate writes.
function trackWrites(node, key) {
  const values = [];
  const { get, set } = Object.getOwnPropertyDescriptor(node, key);
  let value = node[key];
  Object.defineProperty(node, key, {
    get: get ?? (() => value),
    set(next) {
      values.push(next);
      if (set) set.call(this, next);
      else value = next;
    },
  });
  return values;
}

test('word groups derive candidates once per card, only after an exact miss in a nonempty list', async () => {
  let words = [];
  const { emit, window, source } = await setup({
    window_focus_snapshot: () => ({ revision: 1, words, due: 0 }),
  }, 'en', { 'lib/helpers.js': read('lib/helpers.js') + `
    window.derived = [];
    for (const key of ['lemmas', 'isKnownWord']) {
      const original = GlanceHelpers[key];
      GlanceHelpers[key] = (word, ...args) => {
        window.derived.push(word);
        return original(word, ...args);
      };
    }` });
  const text = 'Running RUNNING running. Studies baked.';
  emit('source', text);
  const derived = () => Array.from(window.derived);
  const focus = async list => {
    words = list;
    window.dispatchEvent({ type: 'focus' });
    await flush();
  };
  assert.deepEqual(derived(), []);
  await focus(['run', 'studies', 'bake']);
  assert.deepEqual(derived(), ['running', 'baked']);
  assert.ok(source.children.every(span => span.className === 'w known'));
  await focus([]);
  assert.ok(source.children.every(span => span.className === 'w'));
  await focus(['study']);
  emit('collected', '', 1, { word: 'run', encounters: 1 });
  assert.deepEqual(derived(), ['running', 'baked', 'studies']);
  assert.deepEqual(source.children.map(span => span.className), ['w known', 'w known', 'w known', 'w known', 'w']);
  emit('source', text, 2);
  assert.deepEqual(derived().slice(3), ['running', 'studies', 'baked']);
});

const watchWordsScript = read('main.js') + `
window.watchWords = () => {
  const probes = [], has = known.has;
  known.has = word => { probes.push(word); return has.call(known, word); };
  return probes;
};`;

test('collecting one word skips unrelated dictionary probes on visible and retained cards', async () => {
  const { emit, source, window, id } = await setup({
    window_focus_snapshot: () => ({ revision: 1, words: ['river'], due: 0 }),
  }, 'en', watchWordsScript);
  const probes = window.watchWords();
  emit('source', 'Rivers running RUNNING studies baked plain.');
  const original = [...source.children];
  const writes = original.map(button => trackWrites(button, 'className'));
  const collect = (word, id) => emit('collected', '', id, { word, encounters: 1 });
  assert.ok(probes.includes('plain'));
  probes.length = 0;
  collect('run', 1);
  assert.deepEqual([...probes], ['run']); // Only the duplicate check in rememberWord.
  assert.deepEqual(writes.map(values => values.splice(0)), [[], ['w known'], ['w known'], [], [], []]);
  original[3].click();
  emit('retranslating', '', 2);
  collect('study', 2);
  assert.equal(id('lookup-view').firstElementChild.className, 'w known');
  assert.equal(original[3].className, 'w');
  probes.length = 0;
  id('btn-back').click();
  assert.equal(probes.length, 0);
  assert.deepEqual(writes, [[], [], [], ['w known'], [], []]);
});

test('focus confirms a pending collection or adds one word without probing the whole sentence on back', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    for (const local of [true, false]) {
      const revisions = [];
      let snapshot = { revision: 4, words: ['study', 'river'], due: 0 };
      const { emit, source, window, id, document, position, result } = await setup({
        window_focus_snapshot({ revision }) { revisions.push(revision); return snapshot; },
      }, locale, watchWordsScript);
      const focus = async next => {
        snapshot = next;
        window.dispatchEvent({ type: 'focus' });
        await flush();
      };
      emit('source', 'Studies running RUNNING baked Rivers.');
      const buttons = [...source.children];
      const writes = buttons.map(button => trackWrites(button, 'className'));
      buttons[2].focus();
      source.scrollTop = 48;
      result.scrollTop = 96;
      buttons[2].click();
      emit('retranslating', '', 2);
      if (local) emit('collected', '', 2, { word: 'run', isNew: true });
      await focus({ revision: 5, words: ['run', 'river', 'study'], due: 2 });
      assert.equal(id('lookup-view').firstElementChild.className, 'w known');
      assert.equal(id('due-badge').textContent, '2');
      await focus({ revision: 6, words: ['river', 'study', 'run'], due: 1 });
      await focus({ revision: 6, due: 0 });
      assert.deepEqual(revisions, [null, local ? null : 4, 5, 6]);
      assert.equal(id('due-badge').hidden, true);
      assert.ok(writes.every(values => !values.length));
      const probes = window.watchWords();
      id('btn-back').click();
      assert.deepEqual(writes, [[], ['w known'], ['w known'], [], []]);
      assert.ok(buttons.every((node, i) => node === source.children[i]));
      assert.equal(document.activeElement, buttons[2]);
      assert.deepEqual(position(), [96, 48]);
      assert.deepEqual([...probes], []);
    }
  }
});

test('a replacement of equal size or one larger reconciles removed words and multiple new hits', async () => {
  let words = ['run', 'study'];
  const { emit, source, window, id } = await setup({
    window_focus_snapshot: () => ({ revision: 1, words, due: 0 }),
  });
  emit('source', 'Running studies baked rivers cats.');
  const hits = () => source.children.filter(node => node.className === 'w known').map(node => node.textContent);
  const focus = async next => {
    words = next;
    window.dispatchEvent({ type: 'focus' });
    await flush();
  };
  assert.deepEqual(hits(), ['Running', 'studies']);
  await focus(['study', 'bake']);
  assert.deepEqual(hits(), ['studies', 'baked']);
  source.children[0].click();
  await focus(['river', 'bake', 'cat']);
  assert.deepEqual(hits(), ['studies', 'baked']);
  id('btn-back').click();
  assert.deepEqual(hits(), ['baked', 'rivers', 'cats']);
  await focus([]);
  assert.deepEqual(hits(), []);
  await focus(['run']);
  assert.deepEqual(hits(), ['Running']);
});

test('a retained card reconciles the first addition, multiple additions and intervening snapshots', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    let words = [], request = 1;
    const { emit, source, window, id, document, position, result } = await setup({
      window_focus_snapshot: () => ({ revision: request, words, due: 0 }),
    }, locale);
    emit('source', 'Run running RUNNING studies baked plain.');
    const original = [...source.children];
    const active = original.at(-1);
    const highlights = () => original.filter(word => word.className === 'w known').map(word => word.textContent);
    const open = () => {
      active.focus();
      source.scrollTop = 48;
      result.scrollTop = 96;
      active.click();
      emit('retranslating', '', ++request);
    };
    const collect = word => emit('collected', '', request, { word, encounters: 1 });
    const refresh = async list => {
      words = list;
      window.dispatchEvent({ type: 'focus' });
      await flush();
    };
    const back = expected => {
      id('btn-back').click();
      assert.deepEqual(highlights(), expected);
      assert.ok(original.every((node, i) => node === source.children[i]));
      assert.equal(document.activeElement, active);
      assert.deepEqual(position(), [96, 48]);
    };
    open();
    collect('run');
    collect('run');
    assert.deepEqual(highlights(), []);
    back(['Run', 'running', 'RUNNING']);
    open();
    collect('study');
    collect('bake');
    assert.deepEqual(highlights(), ['Run', 'running', 'RUNNING']);
    back(['Run', 'running', 'RUNNING', 'studies', 'baked']);
    open();
    collect('plain');
    await refresh(['bake']);
    back(['baked']);
    open();
    await refresh([]);
    collect('studies');
    back(['studies']);
  }
});

test('same-card lookups write one class per changed word and skip intermediate hidden lists', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    let words = ['run', 'studies'];
    const { emit, source, window, id, document, result, position } = await setup({
      window_focus_snapshot: () => ({ revision: 1, words, due: 0 }),
    }, locale);
    emit('source', 'Running RUNNING studies. Baked BAKED!');
    const original = [...source.children];
    const writes = original.map(button => trackWrites(button, 'className'));
    const changes = () => writes.flatMap((values, index) => values.splice(0).map(value => [index, value]));
    const refresh = async next => {
      words = next;
      window.dispatchEvent({ type: 'focus' });
      await flush();
    };
    await refresh(['running', 'study']);
    assert.deepEqual(changes(), []); // Same hits via different forms.
    await refresh(['study', 'bake']);
    assert.deepEqual(changes(), [[0, 'w'], [1, 'w'], [3, 'w known'], [4, 'w known']]);

    original[4].focus();
    source.scrollTop = 48;
    result.scrollTop = 96;
    original[4].click();
    await refresh([]);
    await refresh(['run', 'studies', 'baked']);
    assert.deepEqual(changes(), []);
    id('btn-back').click();
    assert.deepEqual(changes(), [[0, 'w known'], [1, 'w known']]);
    assert.ok(original.every((word, i) => word === source.children[i] && word.className === 'w known'));
    assert.equal(document.activeElement, original[4]);
    assert.deepEqual(position(), [96, 48]);

    original[4].click();
    await refresh(['running', 'study', 'bake']);
    id('btn-back').click();
    assert.deepEqual(changes(), []);
    await refresh([]);
    assert.deepEqual(changes(), original.map((_, i) => [i, 'w']));
    assert.ok(original.every(word => word.classList.contains('w') && !word.classList.contains('known')));
  }
});

test('case variants keep their own text, offsets and focus through hidden list replacements', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    let words = ['run', 'studies'];
    let lookup;
    const { emit, window, id, source, document, position, result } = await setup({
      retranslate: args => { lookup = args; return 2; },
      window_focus_snapshot: () => ({ revision: 1, words, due: 0 }),
    }, locale);
    const text = 'Running. 🌱 RUNNING studies! running baked.';
    emit('source', text);
    const original = [...source.children];
    const classes = () => original.map(span => span.className);
    const initial = ['w known', 'w known', 'w known', 'w known', 'w'];
    assert.deepEqual(classes(), initial);
    original[1].focus();
    result.scrollTop = 97;
    source.scrollTop = 45;
    original[1].click();
    assert.equal(lookup.text, 'RUNNING');
    assert.equal(lookup.context, '🌱 RUNNING studies!');
    for (const next of [[], ['run'], ['study', 'bake']]) {
      words = next;
      window.dispatchEvent({ type: 'focus' });
      await flush();
      assert.deepEqual(classes(), initial);
    }
    id('btn-back').click();
    assert.deepEqual(classes(), ['w', 'w', 'w known', 'w', 'w known']);
    assert.ok(original.every((span, i) => span === source.children[i]));
    assert.equal(source.textContent, text);
    assert.equal(document.activeElement, original[1]);
    assert.deepEqual(position(), [97, 45]);
  }
});

test('lookup and back reuse the mode labels until a language switch during lookup', async () => {
  const messages = require('../ui/lib/messages.js');
  const { emit, source, id, window } = await setup({}, 'en', {
    'lib/i18n.js': read('lib/i18n.js') + `
      window.modeReads = [];
      const lookupMode = GlanceI18n.msg;
      GlanceI18n.msg = (key, values) => {
        if (['translate', 'dict', 'toSentence', 'toDictionary'].includes(key)) modeReads.push(key);
        return lookupMode(key, values);
      };
    `,
  });
  const check = (index, chip, action) => {
    assert.equal(id('chip').textContent, messages[chip][index]);
    assert.equal(id('btn-mode').textContent, messages[action][index]);
  };
  assert.deepEqual([...window.modeReads], []);
  emit('source', 'First word.');
  source.firstElementChild.click();
  for (const index of [0, 1, 2, 0]) {
    window.applyLanguage(['en', 'zh-CN', 'zh-TW'][index]);
    check(index, 'dict', 'toSentence');
    id('btn-back').click();
    check(index, 'translate', 'toDictionary');
    source.firstElementChild.click();
    check(index, 'dict', 'toSentence');
    assert.deepEqual([...window.modeReads].sort(), ['dict', 'toDictionary', 'toSentence', 'translate']);
    window.modeReads.length = 0;
  }
});

test('lookup renders dictionary mode once and restores capture labels before the next input', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    const { emit, source, id } = await setup({}, locale);
    const app = id('src-app'), language = id('src-language'), chip = id('chip');
    emit('source', 'Short source.');
    assert.ok(app.hidden && language.hidden);
    emit('source', 'Another river.', 2, { app: 'Reader', ocrMs: 10, detectedLanguage: 'en-US' });
    const label = language.textContent;
    assert.ok(label && !language.hidden);
    assert.equal(app.textContent, 'Reader');
    assert.equal(app.hidden, false);
    const toggle = chip.classList.toggle.bind(chip.classList);
    const modes = [];
    chip.classList.toggle = (name, value) => {
      if (name === 'dict') modes.push(value);
      return toggle(name, value);
    };
    source.firstElementChild.click();
    assert.deepEqual(modes, [true]);
    assert.ok(language.hidden);
    assert.equal(app.textContent, 'Reader');
    id('btn-back').click();
    assert.deepEqual(modes, [true, false]);
    assert.equal(language.textContent, label);
    assert.equal(language.hidden, false);
    assert.equal(app.textContent, 'Reader');
    emit('recognizing', '', 3);
    assert.ok(app.hidden && language.hidden);
    assert.equal(app.textContent, '');
    assert.equal(language.textContent, '');
  }
});

test('focus and collection update only changed word groups and preserve selection nodes', async () => {
  let known = ['river'];
  const { emit, source, result, position, window, document } = await setup({
    window_focus_snapshot: () => ({ revision: 1, words: known, due: 2 }),
  });
  const text = 'Rivers flow, rivers flow. <plain> 中文與中文。\n'.repeat(20);
  emit('source', text);
  const original = [...source.children];
  const classes = () => source.children.slice(0, 5).map(node => node.className);
  assert.deepEqual(classes(), ['w known', 'w', 'w known', 'w', 'w']);
  result.scrollTop = 204;
  source.scrollTop = 93;
  window.getSelection = () => ({ isCollapsed: false, anchorNode: original[1] });
  let spans = 0;
  const create = document.createElement;
  document.createElement = tag => { if (tag === 'span') spans++; return create(tag); };
  emit('collected', '', 1, { word: 'flow', encounters: 2 });
  assert.deepEqual(classes(), ['w known', 'w known', 'w known', 'w known', 'w']);
  known = ['plain'];
  window.dispatchEvent({ type: 'focus' });
  await flush();
  assert.deepEqual(classes(), ['w', 'w', 'w', 'w', 'w known']);
  assert.equal(spans, 0);
  assert.ok(original.every((node, i) => source.children[i] === node));
  assert.equal(source.textContent, text);
  assert.deepEqual(position(), [204, 93]);
});

test('new cards start at the top, streaming keeps the reading position and bounds text nodes', async () => {
  const { result, source, emit, renderFrame, tr, position, id } = await setup();
  emit('source', 'First');
  result.scrollTop = 212;
  source.scrollTop = 48;
  emit('source', '原文'.repeat(600), 2);
  assert.deepEqual(position(), [0, 0]);
  const append = tr.append.bind(tr);
  let writes = 0;
  tr.append = data => { writes++; append(data); };
  const chunk = '🌿<plain>\n'.repeat(10);
  emit('delta', chunk, 2);
  assert.equal(tr.textContent, chunk);
  result.scrollTop = 199;
  source.scrollTop = 31;
  for (let i = 0; i < 95; i++) {
    emit('delta', chunk, 2);
    renderFrame();
  }
  emit('delta', '尾', 2);
  emit('done', '', 2);
  renderFrame();
  assert.equal(tr.textContent, chunk.repeat(96) + '尾');
  assert.ok(writes > 0 && writes <= 4, 'adjacent frames should share a text node');
  assert.deepEqual(position(), [199, 31]);
  assert.equal(id('btn-copy').disabled, false);
  emit('recognizing', '', 3);
  assert.deepEqual(position(), [0, 0]);
  assert.equal(tr.textContent, '');
});

test('back replaces a completed lookup directly with the completed or partial translation', async () => {
  for (const complete of [true, false]) {
    const { emit, id, source, tr } = await setup();
    emit('source', 'Last word.');
    emit('delta', '完整');
    emit('delta', '譯文');
    if (complete) emit('done');
    source.lastElementChild.click();
    emit('retranslating', '', 2);
    emit('delta', 'definition', 2);
    emit('done', '', 2);
    assert.equal(tr.textContent, 'definition');

    const text = trackWrites(tr, 'textContent');
    const disabled = ['btn-copy', 'btn-speak-translation', 'btn-explain'].map(key => trackWrites(id(key), 'disabled'));
    id('btn-back').click();
    assert.deepEqual(text, ['完整譯文']);
    assert.deepEqual(disabled, [[false], [!complete], [false]]);
    assert.equal(tr['aria-busy'], 'false');
    assert.equal(tr.classList.contains('fade'), true);
    emit('source', 'Next', 3);
    assert.equal(tr.textContent, '');
    assert.ok(disabled.every(list => list.at(-1) === true));
  }
});

test('back restores both scroll offsets and a queued translation even before lookup completes', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    const main = await setup({}, locale);
    const { source, result, tr, emit, id, position } = main;
    const text = 'Read this sentence. Then read another.\n'.repeat(24);
    emit('source', text);
    emit('delta', '正文'.repeat(400));
    emit('delta', ' tail');
    result.scrollTop = 311.5;
    source.scrollTop = 87;
    source.children[1].click();
    emit('retranslating', '', 2);
    assert.deepEqual(position(), [0, 0]);
    id('btn-back').click();
    await flush();
    emit('delta', 'late', 2);
    emit('done', '', 2);
    emit('error', '', 2, { message: 'translationUnavailable' });
    main.renderFrame();
    assert.equal(id('skeleton').hidden, true);
    assert.equal(id('error').hidden, true);
    assert.equal(source.textContent, text);
    assert.equal(tr.textContent, '正文'.repeat(400) + ' tail');
    assert.deepEqual(position(), [311.5, 87]);
    emit('source', 'Next', 3);
    emit('delta', 'next', 3);
    assert.equal(tr.textContent, 'next');
    assert.deepEqual(position(), [0, 0]);
  }
});

test('explanation returns to the same scrolled card with its word hits', async () => {
  const { source, result, emit, id, position, tr } = await setup();
  emit('source', 'Rivers flow.\n'.repeat(80));
  emit('hits', '', 1, { hits: [{ word: 'rivers', gloss: '河流', encounters: 3 }] });
  emit('delta', '河流'.repeat(500));
  emit('done');
  result.scrollTop = 320;
  source.scrollTop = 70;
  id('btn-explain').click();
  emit('retranslating', '', 2);
  emit('delta', 'Explain', 2);
  emit('done', '', 2);
  assert.deepEqual(position(), [0, 0]);
  id('btn-back').click();
  assert.deepEqual(position(), [320, 70]);
  assert.equal(id('hits').querySelector('.hit').querySelector('.n').textContent, 3);
  assert.equal(tr.textContent, '河流'.repeat(500));
});

test('opening history starts a separate card and drops pending lookup events', async () => {
  const { emit, result, source, position, id, tr, document } = await setup({
    lexicon_list: () => [],
    history_list: () => ({ revision: 0, entries: [{ id: '1', source: 'Saved', result: '存档', mode: 'subtitle', ts: 1 }] }),
  });
  emit('source', 'Previous sentence.');
  source.firstElementChild.click();
  emit('retranslating', '', 2);
  emit('delta', 'pending', 2);
  result.scrollTop = 94;
  id('lookup-view').scrollTop = 36;
  await id('btn-book').click();
  await document.querySelectorAll('.seg button')[1].click();
  id('lex-list').firstElementChild.ondblclick();
  emit('delta', 'late', 2);
  emit('done', '', 2);
  assert.deepEqual(position(), [0, 0]);
  assert.equal(tr.textContent, '存档');
  assert.equal(source.textContent, 'Saved');
  assert.equal(source.hidden, false);
  assert.equal(id('lookup-view').textContent, '');
  assert.equal(id('lookup-view').hidden, true);
  assert.equal(id('btn-back').hidden, true);
  assert.equal(id('skeleton').hidden, true);
  assert.equal(id('chip').textContent, 'Translate');
});

test('large mixed sources preserve word offsets across insertion batches', async () => {
  let lookup;
  const { emit, source } = await setup({ retranslate: args => { lookup = args; return 2; } });
  const text = '树 tree. '.repeat(2050) + 'Final river’s bend.';
  emit('source', text);
  assert.equal(source.textContent, text);
  assert.equal(source.children.length, 2053);
  emit('collected', '', 1, { word: 'tree', encounters: 3 });
  assert.equal(source.children[2049].className, 'w known');
  source.children[2051].click();
  assert.equal(lookup.text, 'river');
  assert.equal(lookup.context, 'Final river’s bend.');
});

test('only the visible source handles word clicks and roving focus, including offset zero', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    const requests = [];
    const { emit, source, id, keydown, document } = await setup({
      retranslate: ({ text, context }) => requests.push([text, context]),
    }, locale);
    const lookup = id('lookup-view');
    emit('source', 'First word. Last word’s turn!');
    const words = [...source.children];
    const stops = () => words.map(word => word.tabIndex);
    source.focus();
    source.click();
    assert.deepEqual(requests, []);
    assert.deepEqual(stops(), [0, -1, -1, -1, -1]);
    words[0].focus();
    keydown('End');
    keydown('ArrowLeft');
    assert.deepEqual(stops(), [-1, -1, -1, 0, -1]);
    keydown('Enter', { repeat: true });
    keydown('Enter');
    assert.deepEqual(requests, [['word', 'Last word’s turn!']]);
    words[1].focus();
    words[1].click();
    lookup.click();
    assert.equal(requests.length, 1);
    assert.deepEqual(stops(), [-1, -1, -1, 0, -1]);
    const nested = lookup.firstElementChild;
    nested.focus();
    keydown(' ');
    assert.deepEqual(requests[1], ['word', 'word']);
    id('btn-back').click();
    assert.equal(document.activeElement, words[3]);
    assert.deepEqual(stops(), [-1, -1, -1, 0, -1]);
    nested.click();
    keydown('Home');
    words[0].click();
    assert.deepEqual(requests.slice(2), [['First', 'First word.']]);
    id('btn-back').click();
    id('btn-edit').click();
    words[2].click();
    assert.equal(requests.length, 3);
    assert.ok([...words, nested].every(word => !word.onclick && !word.onfocus));
  }
});

test('tail lookup uses the clicked occurrence and restores the card in every locale', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    const requests = [];
    const { emit, source, result, document, position, id } = await setup({
      retranslate: ({ mode, text, context }) => requests.push([mode, text, context]),
    }, locale);
    const prefix = 'First river. A different sentence!\n'.repeat(80);
    const last = '🌿 繁體。Cross the river’s bend?!';
    const text = prefix + last;
    emit('source', text);
    const buttons = [...source.children];
    const river = buttons.at(-2);
    assert.equal(river.wordStart, text.lastIndexOf('river'));
    river.focus();
    source.scrollTop = 150;
    result.scrollTop = 92;
    river.click();
    assert.deepEqual(requests, [['dict', 'river', last]]);
    id('btn-back').click();
    assert.equal(source.textContent, text);
    assert.ok(buttons.every((button, i) => source.children[i] === button));
    assert.equal(document.activeElement, river);
    assert.deepEqual(position(), [92, 150]);
    buttons[1].click();
    assert.deepEqual(requests[1], ['dict', 'river', 'First river.']);
    assert.equal(requests.length, 2);
  }
});

test('encounter chips use the first match or fall back to the full source on a miss', async () => {
  const requests = [];
  const { emit, id } = await setup({
    retranslate: ({ text, context }) => requests.push([text, context]),
  });
  const text = '  Earlier sentence. '.repeat(30) + '🌊 River here! Another river.  ';
  emit('source', text);
  emit('hits', '', 1, { hits: ['river', 'missing'].map(word => ({ word, gloss: '词', encounters: 1 })) });
  id('hits').querySelector('.hit').click();
  id('btn-back').click();
  id('hits').querySelectorAll('.hit')[1].click();
  assert.deepEqual(requests, [['river', '🌊 River here!'], ['missing', text.trim()]]);
});

test('rendered word boundaries and offsets match the shared tokenizer before and after lookup', async () => {
  const { emit, source, id } = await setup();
  for (const [i, text] of [
    '🌿你好。<plain> 繁體\nA12b, I’m here. Hello-world! abc--def\t\n',
    "Don't change John's river’s edge. ’quoted’ --- --x123Y-éZ",
    '...\n123🌏 English',
  ].entries()) {
    const expected = wordTokens(text).filter(t => t.word).map(t => [t.text, t.start]);
    emit('source', text, i + 1);
    const check = () => {
      assert.equal(source.textContent, text);
      assert.deepEqual(source.children.map(node => [node.textContent, node.wordStart]), expected);
    };
    check();
    source.firstElementChild.click();
    id('btn-back').click();
    check();
  }
});

test('return reuses word buttons and reconciles local and remote changes made during lookup', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    let words = ['river'];
    const { emit, source, window, id, document, keydown } = await setup({
      window_focus_snapshot: () => ({ revision: 1, words, due: 0 }),
    }, locale);
    emit('source', 'Rivers flow. Other rivers flow.');
    const original = [...source.children];
    const classes = () => source.children.map(node => node.className);
    original[4].focus();
    keydown('Enter');
    emit('retranslating', '', 2);
    emit('collected', '', 2, { word: 'flow', encounters: 1 });
    assert.equal(id('lookup-view').firstElementChild.className, 'w known');
    id('btn-back').click();
    assert.ok(original.every((node, i) => source.children[i] === node));
    assert.deepEqual(classes(), ['w known', 'w known', 'w', 'w known', 'w known']);
    assert.ok(document.activeElement === original[4]);
    keydown('ArrowLeft');
    assert.ok(document.activeElement === original[3]);
    assert.deepEqual(original.map(node => node.tabIndex), [-1, -1, -1, 0, -1]);
    keydown('Enter');
    words = ['other'];
    window.dispatchEvent({ type: 'focus' });
    await flush();
    id('btn-back').click();
    assert.deepEqual(classes(), ['w', 'w', 'w known', 'w', 'w']);
    assert.ok(document.activeElement === original[3]);
  }
});

test('explanation and an unchanged edit keep the source mounted, changed edits discard it', async () => {
  const { emit, source, id, tr } = await setup();
  const text = 'A line. Another line.\n'.repeat(48);
  emit('source', text);
  emit('delta', '译文');
  emit('done');
  const first = source.firstElementChild;
  const replace = source.replaceChildren.bind(source);
  let writes = 0;
  source.replaceChildren = (...items) => { writes++; replace(...items); };
  id('btn-edit').click();
  id('btn-edit').click();
  id('btn-explain').click();
  emit('retranslating', '', 2);
  emit('collected', '', 2, { word: 'line', encounters: 1 });
  id('btn-back').click();
  assert.equal(writes, 0);
  assert.ok(first === source.firstElementChild);
  assert.equal(source.children[1].className, 'w known');
  assert.equal(tr.textContent, '译文');
  id('btn-edit').click();
  id('source').value = 'New line';
  id('btn-edit').click();
  assert.equal(writes, 1);
  assert.equal(source.textContent, 'New line');
  assert.ok(first !== source.firstElementChild);
  assert.equal(source.children[1].className, 'w known');
});

test('back restores batched words across nested lookups and closes the lookup editor', async () => {
  const { emit, source, id, document } = await setup();
  const text = '🌏 tree. '.repeat(2050) + 'Final river’s bend.';
  emit('source', text);
  const last = source.lastElementChild;
  last.focus();
  last.click();
  id('lookup-view').firstElementChild.click();
  id('btn-edit').click();
  id('source').value = 'Discard me';
  id('btn-back').click();
  assert.equal(source.hidden, false);
  assert.equal(id('source').hidden, true);
  assert.equal(id('btn-retranslate').hidden, true);
  assert.equal(id('source').value, text);
  assert.equal(source.textContent, text);
  assert.equal(source.children.length, 2053);
  assert.ok(source.lastElementChild === last && document.activeElement === last);
  assert.equal(last.previousElementSibling.wordStart, text.lastIndexOf('river'));
  emit('source', text, 3);
  assert.ok(source.lastElementChild !== last);
  assert.equal(source.firstElementChild.tabIndex, 0);
});

test('a pending captured source can be restored from a hit before either markup frame', async () => {
  const { emit, source, id, renderFrame } = await setup();
  const text = 'A river. '.repeat(90);
  emit('source', text, 1, { ocrMs: 5 });
  emit('hits', '', 1, { hits: [{ word: 'river', gloss: '河', encounters: 1 }] });
  assert.equal(source.children.length, 0);
  id('hits').querySelector('.hit').click();
  id('btn-back').click();
  assert.equal(source.textContent, text);
  assert.equal(source.children.length, 180);
  const first = source.firstElementChild;
  renderFrame();
  renderFrame();
  assert.ok(first === source.firstElementChild);
});

test('leaving an unchanged capture editor preserves deferred markup and the language label', async () => {
  const { emit, source, renderFrame, id, keydown } = await setup();
  const text = 'One river. '.repeat(80);
  emit('source', text, 1, { ocrMs: 0, detectedLanguage: 'en-US' });
  renderFrame();
  id('btn-edit').click();
  keydown('Escape');
  assert.equal(source.children.length, 0);
  assert.equal(source.textContent, text);
  assert.equal(id('src-language').textContent, 'Likely English');
  renderFrame();
  assert.equal(source.children.length, 160);
  assert.equal(source.firstElementChild.tabIndex, 0);
});

test('lookup keeps the entire sentence mounted without rewriting it in any locale', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    const { emit, source, id, document, keydown } = await setup({}, locale);
    const lookup = id('lookup-view');
    const text = 'We cross the bridge. 繁體和简体。\n'.repeat(120);
    emit('source', text);
    const original = [...source.children];
    let writes = 0;
    const replace = source.replaceChildren.bind(source);
    source.replaceChildren = (...args) => { writes++; replace(...args); };
    for (const index of [479, 0, 203]) {
      original[index].focus();
      keydown('Enter');
      assert.equal(source.hidden, true);
      assert.equal(source.textContent, text);
      assert.ok(original.every((word, i) => source.children[i] === word));
      assert.equal(lookup.hidden, false);
      assert.equal(lookup.textContent, original[index].textContent);
      assert.equal(lookup.title, source.title);
      assert.equal(lookup['aria-label'], source['aria-label']);
      assert.equal(lookup['aria-describedby'], 'source-hint');
      assert.equal(lookup.firstElementChild.tabIndex, 0);
      keydown('Escape');
      assert.equal(source.hidden, false);
      assert.equal(lookup.hidden, true);
      assert.equal(lookup.textContent, '');
      assert.ok(document.activeElement === original[index]);
      assert.equal(writes, 0);
    }
  }
});

test('editing an explanation and drilling down preserve the original source and focus', async () => {
  const { emit, id, source, document, keydown } = await setup();
  const text = 'Keep the original sentence.';
  emit('source', text);
  emit('delta', '原文');
  emit('done');
  const original = source.firstElementChild;
  const explain = id('btn-explain'), lookup = id('lookup-view');
  explain.focus();
  explain.click();
  emit('retranslating', '', 2);
  id('btn-edit').click();
  id('source').value = 'Another phrase';
  id('btn-edit').click();
  assert.equal(source.hidden, true);
  assert.equal(lookup.textContent, 'Another phrase');
  lookup.firstElementChild.focus();
  keydown('End');
  assert.ok(document.activeElement === lookup.lastElementChild);
  keydown('Enter');
  assert.equal(lookup.textContent, 'phrase');
  id('btn-back').click();
  assert.equal(source.textContent, text);
  assert.ok(source.firstElementChild === original);
  assert.ok(document.activeElement === explain);
  assert.equal(lookup.textContent, '');
});

test('fresh input or recognition clears both the lookup and its return target', async () => {
  for (const kind of ['source', 'recognizing', 'error']) {
    const { emit, id, source } = await setup();
    const lookup = id('lookup-view');
    emit('source', 'A long sentence. '.repeat(150));
    source.scrollTop = 56;
    source.lastElementChild.click();
    id('btn-edit').click();
    emit(kind, 'New source', 3, { message: 'translationUnavailable' });
    assert.equal(source.hidden, false);
    assert.equal(source.scrollTop, 0);
    assert.equal(source.textContent, kind === 'source' ? 'New source' : '');
    assert.equal(lookup.hidden, true);
    assert.equal(lookup.textContent, '');
    assert.equal(id('btn-back').hidden, true);
    assert.equal(id('source').hidden, true);
  }
});

test('collection reads selections only from the visible lookup and refreshes the retained sentence', async () => {
  const saved = [];
  const { emit, id, source, window } = await setup({
    lexicon_add_manual: args => { saved.push(args.word); return { word: args.word }; },
  });
  emit('source', 'We love the river and the bridge.');
  const river = source.children[3];
  river.click();
  emit('retranslating', '', 2);
  const select = (node, text) => {
    window.getSelection = () => ({
      isCollapsed: false, rangeCount: 1, toString: () => text,
      getRangeAt: () => ({ commonAncestorContainer: node }),
    });
  };
  select(source.lastElementChild, 'bridge');
  await id('btn-collect').click();
  const lookup = id('lookup-view');
  select(lookup.firstElementChild, 'riv');
  await id('btn-collect').click();
  assert.deepEqual(saved, ['river', 'riv']);
  assert.equal(river.className, 'w');
  assert.equal(lookup.firstElementChild.className, 'w known');
  id('btn-back').click();
  assert.equal(river.className, 'w known');
  assert.equal(source.lastElementChild.className, 'w');
});
