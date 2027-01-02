'use strict';
window.GlanceFamilyExplorer = function ({ $, elem, msg, invoke, entries, show, back, queue, rememberWord, refresh }) {
  const { buildFamilies, status, eligible, enqueue } = window.GlanceWordFamily;
  const get = name => $('#families-' + name);
  const locked = () => !session || !!session.busy || !!session.returning;
  let session;

  function summary(family) {
    let saved = 0, mastered = 0;
    for (const { card } of family.nodes.values()) {
      if (card.entry) saved++;
      if (status(card) === 'mastered') mastered++;
    }
    return { total: family.nodes.size, saved, mastered };
  }

  function renderIndex() {
    const query = get('search').value.trim().toLowerCase();
    const matches = session.families.filter(({ id, nodes, meaning }) =>
      id.includes(query) || msg(meaning).toLowerCase().includes(query) ||
      [...nodes.keys()].some(word => word.includes(query)));
    const rows = matches.map(family => ({ family, ...summary(family) }));
    rows.sort((a, b) => b.saved - a.saved || a.family.id.localeCompare(b.family.id, 'en'));
    get('empty').hidden = !!rows.length;
    get('list').replaceChildren(...rows.map(({ family, total, saved, mastered }) => {
      const button = elem('button', 'part-group');
      button.dataset.root = family.id;
      button.disabled = locked();
      button.append(elem('b', '', family.id), elem('span', '', msg(family.meaning)),
        elem('small', '', msg('familySummary', { total, saved, mastered })));
      button.onclick = () => {
        if (locked()) return;
        session.family = family;
        session.collapsed = new Set();
        session.examples = new Set();
        session.result = null;
        render();
        get('heading').focus();
      };
      return button;
    }));
  }

  function disclosure(label, panel, open, toggle) {
    const button = elem('button', 'ghost');
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-controls', panel.id);
    button.disabled = locked();
    function update() {
      panel.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
    }
    button.onclick = () => {
      if (locked()) return;
      open = !open;
      update();
      toggle(open);
    };
    update();
    return button;
  }

  function exampleFor(card) {
    const panel = elem('div', 'family-example');
    panel.id = 'family-example-' + card.word;
    const sighting = card.entry?.sightings?.find(item => typeof item.sentence === 'string' &&
      new RegExp('\\b' + card.word + '\\b', 'i').test(item.sentence));
    if (sighting) panel.append(elem('p', '', sighting.sentence));
    if (card.base !== card.word) panel.append(elem('small', '', msg('familyBase', { word: card.base })));
    panel.append(elem('strong', '', msg(card.gloss)));
    const english = window.GlanceMessages[card.example][0], translated = msg(card.example);
    const sentence = elem('p', '', english);
    sentence.lang = 'en';
    if (sighting?.sentence !== english) panel.append(sentence);
    if (translated !== english) panel.append(elem('p', '', translated));
    return panel;
  }

  function branch({ card, children }) {
    const { word } = card;
    const item = elem('li', 'family-node');
    item.dataset.word = word;
    const row = elem('div', 'family-row');
    const label = elem('div', 'family-label');
    const name = elem('b', '', word);
    name.lang = 'en';
    label.append(name);
    if (card.split.includes('+')) label.append(elem('small', '', card.split.replaceAll('+', ' + ')));
    const state = status(card);
    const badge = elem('span', 'family-state', state === 'storyDue'
      ? msg('learning') + ' · ' + msg(state) : msg(state));
    badge.dataset.state = state;
    const panel = exampleFor(card);
    const example = disclosure(msg('familyShowExample', { word }), panel, session.examples.has(word),
      open => open ? session.examples.add(word) : session.examples.delete(word));
    example.classList.add('family-show');
    example.textContent = msg('familyExample');
    const add = elem('button', 'ghost primary family-add', msg(card.failed ? 'familyRetry' : 'familyAdd'));
    add.setAttribute('aria-label', msg('familyQueueWord', { word }));
    add.disabled = locked() || !eligible(card);
    add.onclick = () => save(card);
    session.controls.set(word, { example, add });
    row.append(label, badge, example, add);
    item.append(row);
    if (card.failed && eligible(card)) {
      item.append(elem('p', 'family-error', msg(card.entry ? 'familyRetrySaved' : 'familyFailed')));
    }
    item.append(panel);
    if (children.length) {
      const list = elem('ul');
      list.id = 'family-children-' + word;
      list.append(...children.map(branch));
      const toggle = disclosure(msg('familyBranch', { word, count: children.length }), list,
        !session.collapsed.has(word), open => open ? session.collapsed.delete(word) : session.collapsed.add(word));
      toggle.classList.add('family-toggle');
      toggle.textContent = msg('familyBranch', { word, count: children.length });
      item.append(toggle, list);
    }
    return item;
  }

  function pending() {
    // A collapsed branch is still part of the family.
    return [...session.family.nodes.values()].map(node => node.card)
      .filter(card => eligible(card) && (!get('saved').checked || card.entry));
  }

  function batchLabel() {
    const cards = pending();
    get('add').textContent = msg('familyBatch', {
      count: cards.length, fresh: cards.filter(card => !card.entry).length,
    });
    get('add').disabled = locked() || !cards.length;
  }

  function render() {
    const { family, result } = session;
    get('back').disabled = get('all').disabled = get('search').disabled = locked();
    get('error').textContent = session.failedBack ? msg('sentenceReturnFailed') : '';
    get('all').hidden = get('detail').hidden = !family;
    get('index').hidden = !!family;
    if (!family) return renderIndex();
    get('heading').textContent = family.id + ' · ' + msg(family.meaning);
    get('summary').textContent = msg('familySummary', summary(family));
    get('queue').disabled = get('saved').disabled = locked();
    batchLabel();
    get('status').classList.toggle('warn', !!(result?.failed || result?.changed));
    get('status').textContent = session.busy ? msg('familySaving') : result ? msg('storyResult', result) : '';
    session.controls = new Map();
    get('tree').replaceChildren(...family.branches.map(branch));
  }

  async function save(single) {
    if (locked() || !session.family) return;
    const cards = single ? [single] : pending();
    if (!cards.length || !eligible(cards[0])) return;
    const run = session;
    const current = () => run === session;
    run.busy = true;
    run.result = { added: 0, failed: 0, changed: 0 };
    render();
    for (const card of cards) {
      if (!current()) return;
      if (!eligible(card)) continue;
      card.failed = false;
      try {
        await enqueue(card, { invoke, msg, rememberWord, refresh, current });
        run.result.added++;
      } catch (error) {
        if (error === 'writingChanged') {
          card.changed = true;
          run.result.changed++;
        } else {
          card.failed = true;
          run.result.failed++;
        }
      }
    }
    if (!current()) return;
    run.busy = false;
    render();
    if (single) {
      const { add, example } = run.controls.get(single.word);
      (add.disabled ? example : add).focus();
    } else (get('add').disabled ? get('queue') : get('add')).focus();
  }

  $('#lex-families').onclick = () => {
    session = { families: buildFamilies(entries()) };
    get('search').value = '';
    get('saved').checked = false;
    show();
    render();
    get('search').focus();
  };
  get('search').oninput = () => { if (!locked() && !session.family) renderIndex(); };
  get('all').onclick = () => {
    if (locked() || !session.family) return;
    const { id } = session.family;
    session.family = null;
    render();
    const target = Array.from(get('list').children).find(button => button.dataset.root === id);
    (target || get('search')).focus();
  };
  get('saved').onchange = () => { if (!locked() && session.family) batchLabel(); };
  get('add').onclick = () => save();
  get('queue').onclick = () => { if (!locked() && session.family) return queue(); };
  get('back').onclick = () => { if (!locked()) return back(); };

  return {
    relabel: render,
    beginReturn() {
      if (locked()) return false;
      session.returning = true;
      render();
      return true;
    },
    returnFailed() {
      session.returning = false;
      session.failedBack = true;
      render();
      get('back').focus();
    },
    leave() {
      session = null;
      get('list').replaceChildren();
      get('tree').replaceChildren();
    },
  };
};
