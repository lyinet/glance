// Synthetic cases only. Neither the learner's reply nor a lookup goes to a service.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const scenes = require('../ui/lib/roleplay-scenes.js');
const { report, respond } = require('../ui/lib/roleplay.js');

const card = word => ({ word, stage: 0, added: 8, due: 10, reviews: 0, archived: false, definition: 'test',
  gloss: 'test', encounters: 1, last_seen: 8, tags: [], sightings: [] });

async function open({ lang, book = [], save, read, localStorage } = {}) {
  const writes = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: read || (() => structuredClone(book)),
    add_reading_word: args => {
      writes.push(structuredClone(args));
      if (save) return save(args);
      const entry = { ...card(args.word), definition: args.definition, sightings: [{ sentence: args.sentence, ts: 8, app: '' }] };
      book.push(entry);
      return { entry, added: true };
    },
  }, undefined, undefined, localStorage ? { localStorage } : {});
  const get = name => app.id('role-' + name);
  const choose = n => get('choices').children[n].click();
  const type = value => { get('input').value = value; get('submit').click(); };
  await app.id('btn-book').click();
  await app.id('lex-role').click();
  assert.equal(app.id('view-role').hidden, false);
  assert.equal(app.id('view-lexicon').hidden, true);
  assert.equal(get('menu').hidden, false);
  return { ...app, choose, type, get, writes };
}

test('role · all paths use translated prompts, both ways of giving the same reply agree', () => {
  assert.deepEqual(scenes.map(scene => scene.id),
    ['cafe', 'restaurant', 'directions', 'clinic', 'hotel', 'project', 'support']);
  for (const scene of scenes) {
    const goals = scene.turns.map(turn => turn.word);
    assert.equal(new Set(goals).size, 3);
    for (let i = 0; i < 3; i++) {
      const turn = scene.turns[i];
      assert.match(turn.word, /^[a-z]+$/);
      const following = scene.turns[i + 1]?.prompts ?? scene.endings;
      assert.equal(new Set(following).size, 3);
      for (const key of following) assert.equal(messages[key].length, 3);
      assert.equal(respond(scene, i, 'That sounds interesting.').next, following[0]);
      for (const n of [0, 1]) {
        const choice = respond(scene, i, n);
        assert.equal(choice.next, following[n + 1]);
        assert.equal(respond(scene, i, choice.text).next, choice.next);
      }
    }
    for (let path = 0; path < 8; path++) {
      const replies = scene.turns.map((_, i) => respond(scene, i, (path >> i) & 1));
      const expected = goals.filter((_, i) => !(path & (1 << i)));
      assert.deepEqual(report(scene, replies).used, expected);
    }
  }
});

test('role · exact word forms, deduplication, no prompt credit and neutral ambiguous branch', () => {
  const cafe = scenes[0];
  const replies = ['TEA or coffee?', 'The coffeehouse sells milkshakes.', 'Two RECEIPTS, please.'].map((s, i) => respond(cafe, i, s));
  assert.equal(replies[0].next, 'roleCafeDrink');
  assert.deepEqual(report(cafe, replies), { used: ['coffee', 'receipt'], missing: ['milk'], typed: 3, chosen: 0, percent: 67 });
  assert.equal(report(cafe, [respond(cafe, 0, 'Coffee, coffee, coffee!')]).percent, 33);
  for (const value of ['', '  ', '1234', '你好', 'a'.repeat(221), 2, -1, null]) assert.equal(respond(cafe, 0, value), null);
  assert.equal(respond(cafe, 3, 'hello'), null);
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('role · ' + (lang || 'default English') + ' · branch, write, summarize and save new words', async () => {
    const { id, get, choose, type, writes, locale, keydown, document } = await open({
      lang, book: [{ ...card('coffee'), archived: true }],
    });
    assert.equal(locale(), lang || 'en');
    assert.equal(id('lex-role').textContent, messages.roleTitle[i]);
    get('cafe').click();
    assert.equal(get('scene').textContent, messages.roleCafe[i]);
    assert.ok(get('prompt').textContent.includes(messages.roleCafeStart[i]));
    assert.equal(get('targets').children.length, 3);
    const first = get('choices').children[1];
    choose(1);
    first.click(); // A detached control must not choose on the next turn.
    assert.ok(get('prompt').textContent.includes(messages.roleCafeTea[i]));
    assert.equal(get('log').children.length, 1);
    type('  Some oat milk for table five. ');
    assert.ok(get('prompt').textContent.includes(messages.roleCafeOat[i]));
    assert.match(get('coverage').textContent, /1\/3/);
    assert.equal(get('targets').children[1].className, 'used');
    choose(0);
    assert.equal(get('result').hidden, false);
    assert.equal(get('compose').hidden, true);
    assert.ok(get('prompt').textContent.includes(messages.roleCafePaper[i]));
    assert.equal(get('score').textContent, messages.roleScore[i].replace('{percent}', 67).replace('{typed}', 1).replace('{chosen}', 2));
    assert.equal(get('completion').textContent, messages.roleCompletion[i].replace('{done}', 3).replace('{total}', 3)
      .replace('{percent}', 100).replace('{used}', 2).replace('{goals}', 3));
    assert.equal(get('tip').textContent, messages.rolePractice[i].replace('{words}', 'coffee'));
    assert.match(get('log').textContent, /table five/);
    assert.equal(get('words').firstElementChild.lastElementChild.textContent, messages.roleKnown[i]);
    await get('words').children[1].lastElementChild.click();
    assert.deepEqual(writes, [{ word: 'milk', definition: messages.roleMilk[i], sentence: messages.roleMilkYes[0] }]);
    assert.equal(get('all').textContent, messages.roleAddAll[i].replace('{count}', 1));
    await get('all').click();
    assert.deepEqual(writes.map(item => item.word), ['milk', 'receipt']);
    assert.equal(get('all').hidden, true);
    assert.ok(!JSON.stringify(writes).includes('table five'));
    get('again').click();
    assert.equal(get('transcript').hidden, true);
    assert.match(get('coverage').textContent, /0\/3/);
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-role'));
    assert.equal(get('log').textContent, '');
    await id('lex-role').click();
    get('cafe').click();
    for (const n of [0, 0, 0]) choose(n);
    assert.equal(get('all').hidden, true);
    assert.equal(get('tip').textContent, messages.roleComplete[i]);
    assert.match(get('score').textContent, /100%/);
  });
}

test('role · project and support branches, IME, invalid input, scene reset and all typed replies', async () => {
  const { get, type, choose } = await open();
  get('project').click();
  type('   ');
  assert.equal(get('invalid').textContent, messages.roleInvalid[0]);
  const input = get('input');
  input.value = 'Let’s move the deadline to Monday.';
  input.onkeydown({ key: 'Enter', isComposing: true });
  input.onkeydown({ key: 'Enter', repeat: true, preventDefault() {} });
  assert.equal(get('log').children.length, 0);
  input.onkeydown({ key: 'Enter', preventDefault() {} });
  assert.equal(get('prompt').textContent, messages.roleProjectMonday[0]);
  type('I will post the draft in chat.');
  assert.equal(get('prompt').textContent, messages.roleProjectChat[0]);
  type('Leave your feedback as comments.');
  assert.equal(get('prompt').textContent, messages.roleProjectNotes[0]);
  assert.match(get('score').textContent, /100% · 3 written · 0 selected/);
  get('pick').click();
  get('support').click();
  assert.equal(get('log').children.length, 0);
  choose(1);
  assert.equal(get('prompt').textContent, messages.roleSupportLoss[0]);
  type('A refund would help.');
  assert.equal(get('prompt').textContent, messages.roleSupportCredit[0]);
  choose(1);
  assert.equal(get('prompt').textContent, messages.roleSupportPhone[0]);
  assert.match(get('score').textContent, /0%/);
});

test('role · partial batch failure retries only unresolved words and handles existing cards', async () => {
  let release;
  const { get, choose, writes } = await open({ save: ({ word }) => {
    if (word === 'reservation') return new Promise(resolve => { release = resolve; });
    return { added: word !== 'breakfast', entry: card(word) };
  } });
  get('hotel').click();
  for (const n of [0, 0, 0]) choose(n);
  const save = get('all').click();
  get('pick').click();
  get('all').click();
  assert.equal(get('back').disabled, true);
  assert.equal(writes.length, 1);
  release({ added: true, entry: card('unexpected') });
  await save;
  assert.equal(get('status').textContent, messages.roleFailed[0].replace('{words}', 'reservation'));
  assert.equal(get('words').lastElementChild.lastElementChild.textContent, messages.roleKnown[0]);
  assert.equal(get('all').textContent, messages.roleAddAll[0].replace('{count}', 1));
  const retry = get('all').click();
  release({ added: true, entry: card('reservation') });
  await retry;
  assert.deepEqual(writes.map(w => w.word), ['reservation', 'balcony', 'breakfast', 'reservation']);
  assert.equal(get('all').hidden, true);
  assert.match(get('status').textContent, /Added 2 · Already in Wordbook 1/);
});

function memory() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    saved: () => JSON.parse(data.get('glance.roleplay.v1')),
  };
}

test('role · independent scene progress, translated resume and completed summary without typed text', async () => {
  const localStorage = memory();
  const a = await open({ localStorage });
  a.get('directions').click();
  assert.equal(a.get('hint').textContent, messages.roleHint[0].replace('{word}', 'station'));
  a.type('I want to reach the train station near the blue fountain.');
  assert.equal(a.get('prompt').textContent, messages.roleDirectionsRail[0]);
  a.choose(1);
  assert.equal(a.get('prompt').textContent, messages.roleDirectionsBus[0]);
  a.get('pick').click();
  assert.match(a.get('directions').textContent, /Resume · 2\/3 turns/);
  a.get('clinic').click();
  a.choose(0);
  assert.deepEqual(localStorage.saved(), {
    directions: [{ branch: 1, hits: ['station'] }, 1], clinic: [0],
  });
  await a.get('back').click();
  assert.equal(a.get('log').textContent, '');

  const b = await open({ localStorage, lang: 'zh-CN' });
  assert.ok(b.get('directions').textContent.includes(messages.roleResume[1].replace('{done}', 2).replace('{total}', 3)));
  b.get('directions').click();
  assert.ok(b.get('prompt').textContent.includes(messages.roleDirectionsBus[1]));
  assert.ok(b.get('log').textContent.includes(messages.roleWritten[1]));
  assert.match(b.get('coverage').textContent, /1\/3/);
  assert.equal(b.get('hint').textContent, messages.roleHint[1].replace('{word}', 'map'));
  b.type('Can you draw the route on the map?');
  assert.match(b.get('score').textContent, /100%/);
  assert.deepEqual(localStorage.saved().directions[2], { branch: 1, hits: ['route', 'map'] });
  b.get('pick').click();
  b.get('clinic').click();
  assert.ok(b.get('prompt').textContent.includes(messages.roleClinicToday[1]));
  b.get('restart').click();
  assert.deepEqual(localStorage.saved().clinic, []);
  assert.equal(b.get('restart').hidden, true);

  const c = await open({ localStorage, lang: 'zh-TW' });
  assert.ok(c.get('directions').textContent.includes(messages.roleFinished[2].replace('{used}', 3).replace('{total}', 3)));
  assert.equal(c.get('clinic').textContent, messages.roleClinic[2]);
  c.get('directions').click();
  assert.equal(c.get('result').hidden, false);
  assert.ok(c.get('prompt').textContent.includes(messages.roleDirectionsMap[2]));
  assert.equal(c.get('score').textContent, messages.roleScore[2].replace('{percent}', 100).replace('{typed}', 2).replace('{chosen}', 1));
  assert.equal(c.get('tip').textContent, messages.roleComplete[2]);
  await c.get('all').click();
  assert.deepEqual(c.writes.map(w => w.word), ['station', 'route', 'map']);
  assert.equal(c.writes[0].sentence, messages.roleFindStation[0]);
  assert.ok(!JSON.stringify(c.writes).includes('blue fountain'));
  c.get('again').click();
  assert.deepEqual(localStorage.saved().directions, []);
  assert.equal(c.get('log').children.length, 0);
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('role · ' + (lang || 'default English') + ' · order dinner and check in at the clinic', async () => {
    const { get, choose, type, writes } = await open({ lang, localStorage: memory() });
    get('restaurant').click();
    type('Please bring the menu.');
    assert.ok(get('prompt').textContent.includes(messages.roleRestaurantMenu[i]));
    choose(1);
    assert.ok(get('prompt').textContent.includes(messages.roleRestaurantFish[i]));
    type('Can we pay the bill?');
    assert.ok(get('prompt').textContent.includes(messages.roleRestaurantPay[i]));
    assert.equal(get('tip').textContent, messages.rolePractice[i].replace('{words}', 'vegetarian'));
    get('pick').click();
    get('clinic').click();
    choose(1);
    assert.ok(get('prompt').textContent.includes(messages.roleClinicLater[i]));
    type('I would like a paper form.');
    assert.ok(get('prompt').textContent.includes(messages.roleClinicPaper[i]));
    choose(0);
    assert.ok(get('prompt').textContent.includes(messages.roleClinicDesk[i]));
    assert.equal(get('tip').textContent, messages.rolePractice[i].replace('{words}', 'appointment'));
    await get('all').click();
    assert.deepEqual(writes.map(w => w.word), ['appointment', 'form', 'reception']);
    assert.equal(writes[1].definition, messages.roleForm[i]);
  });
}

test('role · invalid checkpoints cannot supply prompts, inject words or overwrite saved progress', async () => {
  const raw = JSON.stringify({
    directions: [{ branch: 42, hits: ['station'] }],
    clinic: [{ branch: 1, hits: ['injected'] }],
    cafe: [1, 0, 1, 0],
    restaurant: [0, 1],
  });
  let writes = 0;
  const { get, choose } = await open({ localStorage: { getItem: () => raw, setItem() { writes++; } } });
  assert.equal(get('storage').textContent, messages.roleReadFailed[0]);
  assert.match(get('restaurant').textContent, /Resume · 2\/3 turns/);
  for (const scene of ['directions', 'clinic', 'cafe']) {
    get(scene).click();
    assert.match(get('coverage').textContent, /0\/3/);
    choose(1);
    get('pick').click();
  }
  assert.equal(writes, 0);
});

test('role · storage failure leaves the session playable and a later save includes earlier replies', async () => {
  const localStorage = memory();
  const save = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('storage unavailable'); };
  const { get, choose } = await open({ localStorage });
  get('hotel').click();
  choose(0);
  assert.equal(get('storage').textContent, messages.roleUnsaved[0]);
  get('pick').click();
  get('hotel').click();
  assert.equal(get('prompt').textContent, messages.roleHotelBooked[0]);
  localStorage.setItem = save;
  choose(1);
  assert.equal(get('storage').textContent, '');
  assert.deepEqual(localStorage.saved().hotel, [0, 1]);
});
