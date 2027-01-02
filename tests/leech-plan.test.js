// The real page and review controls run against a disposable, synthetic book.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const sample = (patch = {}) => ({
  marker: { word: 'river', added: 10, due: 240, reviews: 8 },
  gloss: 'a stream', note: '', lapses: 4, interval_setbacks: 2,
  last_forgot: 1700000000, correct_streak: 2, interval_days: 5, suspended: false,
  ...patch,
});
const progress = { today_reviewed: 0, daily_goal: 15, current_streak: 1, due_count: 0 };
const card = item => ({
  word: item.marker.word, added: item.marker.added, encounters: 4, gloss: item.gloss, definition: 'water',
  preview: { again: 1, hard: 2, good: 4, easy: 6 }, leech_check: item.marker,
  sightings: [{ sentence: 'The river flows past a mountain.', app: 'Test', ts: 1 }],
});

async function open({ lang, items = [sample()], handlers = {} } = {}) {
  const edits = [], grades = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => [],
    leech_plan: () => structuredClone(items),
    leech_edit({ check, action }) {
      edits.push(structuredClone({ check, action }));
      const row = items.find(row => row.marker.word === check.marker.word);
      assert.deepEqual(structuredClone(check), row);
      if (typeof action === 'object') row.note = action.note.trim();
      if (action === 'relearn') row.interval_days = row.correct_streak = 0;
      if (action === 'resume' || action === 'relearn') row.marker.due = 80;
      if (action === 'suspend' || action === 'resume') row.suspended = action === 'suspend';
      return structuredClone(row);
    },
    leech_round: () => ({ cards: items.filter(row => !row.suspended).map(card), progress }),
    leech_review_grade(args) {
      grades.push(structuredClone(args));
      items.splice(0, 1);
      return { ...progress, today_reviewed: 1 };
    },
    echo_today() {
      const cards = items.filter(row => !row.suspended && row.marker.due <= 100).map(card);
      return { as_of: 100, next_due: null, items: cards.map(c => ({ word: c.word, due: 80, interval_days: 5 })),
        ready_count: cards.length, round: { cards, progress } };
    },
    ...handlers,
  });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-leech').click();
  assert.equal(id('view-leech').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  const get = part => id('leech-' + part);
  const field = (part, index = 0) => get('items').children[index].querySelector('.leech-' + part);
  const draft = text => {
    const note = field('note');
    note.value = text;
    note.oninput();
  };
  return { ...app, get, field, draft, edits, grades };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('leech · ' + (lang || 'default English') + ' · inspect evidence, save note, suspend, resume and relearn', async () => {
    const { locale, get, field, draft, edits, id, document } = await open({ lang });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-leech').textContent, messages.leechTitle[i]);
    assert.equal(id('view-leech').getAttribute('aria-label'), messages.leechTitle[i]);
    assert.equal(get('rule').textContent, messages.leechRule[i]);
    assert.match(get('rule').textContent, /3.*2/);
    const date = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    assert.ok(field('evidence').textContent.includes(messages.leechEvidence[i]
      .replace('{misses}', 4).replace('{drops}', 2).replace('{date}', date.format(1700000000000))));
    assert.match(field('progress').textContent, /2\/3/);
    assert.equal(field('toggle').textContent, messages.leechSuspend[i]);
    assert.equal(field('reset').textContent, messages.leechRelearn[i]);
    assert.equal(field('save').disabled, true);
    draft('  bend like a ribbon  ');
    await field('save').click();
    assert.equal(field('note').value, 'bend like a ribbon');
    assert.equal(get('status').textContent, messages.leechSaved[i].replace('{word}', 'river'));
    await field('toggle').click();
    assert.equal(field('toggle').textContent, messages.leechResume[i]);
    assert.ok(field('progress').textContent.includes(messages.leechPaused[i]));
    assert.equal(field('reset').disabled, true);
    assert.equal(get('start').disabled, true);
    await get('start').click();
    await get('refresh').click();
    assert.equal(field('note').value, 'bend like a ribbon');
    assert.equal(field('toggle').textContent, messages.leechResume[i]);
    await field('toggle').click();
    assert.equal(get('status').textContent, messages.leechDue[i].replace('{word}', 'river'));
    assert.equal(get('start').disabled, false);
    await field('reset').click();
    assert.match(field('progress').textContent, /0\/3/);
    assert.ok(field('evidence').textContent.includes(messages.leechInterval[i].replace('{days}', 0)));
    assert.deepEqual(edits.map(e => e.action), [{ note: '  bend like a ribbon  ' }, 'suspend', 'resume', 'relearn']);
    assert.equal(edits[3].check.marker.due, 80);
    await get('back').click();
    assert.equal(document.activeElement, id('lex-leech'));
    assert.equal(get('items').children.length, 0);
  });

  test('leech · ' + (lang || 'default English') + ' · focused grade passes the marker and graduation refreshes the plan', async () => {
    const { id, get, document, grades, keydown } = await open({ lang });
    await get('start').click();
    assert.equal(id('rv-title').textContent, messages.leechTitle[i]);
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'river');
    await document.querySelectorAll('.rv-grade')[2].click();
    assert.deepEqual(grades, [{ word: 'river', grade: 'good', check: sample().marker }]);
    assert.ok(id('rv-done').textContent.includes(messages.stubbornReviewDone[i]));
    await id('rv-quit').click();
    assert.equal(id('view-leech').hidden, false);
    assert.equal(get('summary').textContent, messages.leechEmpty[i]);
    assert.equal(get('start').disabled, true);
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-leech'));
  });
}

test('leech · resume puts the same word in today’s review', async () => {
  const { get, field, id } = await open({ items: [sample({ suspended: true })] });
  await field('toggle').click();
  await get('queue').click();
  assert.equal(id('view-review').hidden, false);
  await id('queue-start').click();
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'river');
});

test('leech · relabel, reset and suspension preserve the unsaved draft while isolating neighboring words', async () => {
  const other = sample({ marker: { ...sample().marker, word: 'stone' }, note: 'pebble' });
  const { get, field, draft, window } = await open({ items: [sample(), other] });
  draft('draft');
  window.applyLanguage('zh-TW');
  assert.equal(field('save').textContent, messages.leechSaveNote[2]);
  await field('reset').click();
  await field('toggle').click();
  assert.equal(field('note').value, 'draft');
  assert.equal(field('note', 1).value, 'pebble');
  assert.equal(get('start').disabled, false);
  assert.equal(get('summary').textContent, messages.leechSummary[2].replace('{active}', 1).replace('{paused}', 1));
  await field('save').click();
  await get('refresh').click();
  assert.equal(field('note').value, 'draft');
  assert.equal(field('toggle').textContent, messages.leechResume[2]);
});

test('leech · invalid reads, write failure, changed word and invalid receipt never claim success', async () => {
  let calls = 0, reads = 0;
  const { get, field, draft } = await open({ handlers: {
    leech_plan: () => ++reads === 1 ? [sample({ last_forgot: 0 })] : [sample()],
    leech_edit() {
      if (++calls === 1) throw 'leechNoteInvalid';
      if (calls === 2) throw 'leechSaveFailed';
      if (calls === 3) return sample({ suspended: false });
      throw 'leechChanged';
    },
  } });
  assert.equal(get('status').textContent, messages.leechLoadFailed[0]);
  await get('refresh').click();
  draft('untouched');
  await field('save').click();
  assert.equal(get('status').textContent, messages.leechNoteInvalid[0]);
  for (let i = 0; i < 2; i++) {
    await field('toggle').click();
    assert.equal(get('status').textContent, messages.leechSaveFailed[0]);
    assert.equal(field('toggle').textContent, messages.leechSuspend[0]);
    assert.equal(field('note').value, 'untouched');
  }
  await field('reset').click();
  assert.equal(get('status').textContent, messages.leechChanged[0]);
  assert.equal(get('start').disabled, true);
  assert.equal(field('save').disabled, true);
  await get('refresh').click();
  assert.equal(get('start').disabled, false);
});

test('leech · one write at a time and reopening waits for the pending receipt, then reads fresh state', async () => {
  let finish, saved = false, writes = 0, reads = 0;
  const { get, field, id, keydown } = await open({ handlers: {
    leech_plan: () => { reads++; return [sample({ suspended: saved })]; },
    leech_edit: () => new Promise(resolve => {
      writes++;
      finish = () => { saved = true; resolve(sample({ suspended: true })); };
    }),
  } });
  const pending = field('toggle').click();
  assert.equal(get('refresh').disabled, true);
  assert.equal(field('reset').disabled, true);
  await field('toggle').click();
  keydown('Escape');
  assert.equal(id('view-leech').hidden, false);
  assert.equal(writes, 1);
  await id('btn-settings').click();
  await id('btn-book').click();
  const reopened = id('lex-leech').click();
  assert.equal(reads, 1);
  finish();
  await pending;
  await reopened;
  assert.equal(reads, 2);
  assert.equal(field('toggle').textContent, messages.leechResume[0]);
  assert.equal(get('status').textContent, '');
  assert.equal(get('start').disabled, true);
});
