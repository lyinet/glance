const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const noon = Date.UTC(2024, 1, 29, 12) / 1000;
const path = 'Downloads/Glance-flashcards-2024-02-29-2.html';
const locales = ['en', 'zh-CN', 'zh-TW'];

function queue(words, ready = words.length) {
  return {
    as_of: noon, ready_count: ready, next_due: ready < words.length ? noon + 60 : null,
    items: words.map((word, i) => ({ word, due: i < ready ? noon : noon + 60, interval_days: 2 })),
    round: {
      cards: words.slice(0, Math.min(30, ready)).map(word => ({ word, gloss: 'not for IPC' })),
      progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
    },
  };
}

async function openQueue(read, save, ui_lang, { now = () => noon * 1000, ...handlers } = {}) {
  const { id } = await start('index', { ui_lang }, {
    echo_today: read, export_review_flashcards: save, ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return now(); } } });
  await id('lex-today').click();
  return { id, button: id('queue-flashcards'), notice: id('queue-flashcards-message') };
}

test('flashcard translations, labels, README actions and placeholders align in all three locales', () => {
  for (const suffix of ['Export', 'Note', 'Empty', 'Busy', 'Failed', 'Title', 'Front', 'Back']) {
    const row = messages['flashcards' + suffix];
    assert.equal(row.length, 3);
    for (const cell of row) {
      assert.ok(cell.trim());
      assert.deepEqual(cell.match(/\{\w+\}/g), row[0].match(/\{\w+\}/g));
    }
  }
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const doc = readFileSync(join(__dirname, '..', file), 'utf8');
    assert.ok(doc.includes('**' + messages.flashcardsExport[i] + '**'));
    assert.ok(doc.includes('Glance-flashcards-YYYY-MM-DD.html'));
  }
});

for (const [i, locale] of locales.entries()) {
  test(locale + ' · includes all pages in order and later words without sending card metadata', async () => {
    const words = Array.from({ length: 31 }, (_, j) => 'word' + j).concat(['<b>&"later\'</b>']);
    let args;
    const { id, button, notice } = await openQueue(() => queue(words, 31), a => {
      args = structuredClone(a);
      return path;
    }, locale);
    assert.equal(button.getAttribute('aria-describedby'), 'queue-flashcards-message');
    assert.equal(notice.getAttribute('role'), 'status');
    assert.equal(button.textContent, messages.flashcardsExport[i]);
    assert.equal(notice.textContent, messages.flashcardsNote[i]);
    assert.equal(button.disabled, false);
    id('queue-next').click();
    assert.equal(id('queue-rows').children.length, 2);
    await button.click();
    assert.deepEqual(args, {
      words, asOf: noon, tag: null, lang: locale,
      labels: [messages.flashcardsTitle[i], messages.flashcardsFront[i], messages.flashcardsBack[i]],
    });
    assert.equal(notice.textContent, messages.exported[i].replace('{path}', path));
    assert.equal(button.disabled, false);
  });

  test(locale + ' · empty disables export, later-only still prints without starting a review', async () => {
    let writes = 0, plan = queue([]);
    const { id, button, notice } = await openQueue(() => plan, () => { writes++; return path; }, locale);
    assert.equal(button.disabled, true);
    assert.equal(notice.textContent, messages.flashcardsEmpty[i]);
    await button.click();
    assert.equal(writes, 0);
    plan = queue(['only later'], 0);
    await id('rv-refresh').click();
    assert.equal(button.disabled, false);
    assert.equal(id('queue-start').hidden, true);
    await button.click();
    assert.equal(writes, 1);
  });
}

for (const [locale, column] of [['zh-CN', 1], ['zh-TW', 2]]) {
  for (const key of ['flashcardsEmpty', 'flashcardsNote', 'flashcardsBusy', 'flashcardsFailed', 'exported']) {
    test(locale + ' · late config translates ' + key + ' in place', async () => {
      const config = Promise.withResolvers(), pending = Promise.withResolvers();
      let reads = 0, writes = 0;
      const { button, notice } = await openQueue(() => {
        reads++;
        return queue(key === 'flashcardsEmpty' ? [] : ['a']);
      }, () => {
        writes++;
        if (key === 'flashcardsFailed') throw Error('synthetic');
        return key === 'flashcardsBusy' ? pending.promise : path;
      }, undefined, { get_config: () => config.promise });

      let request;
      if (key === 'flashcardsBusy') request = button.click();
      else if (key !== 'flashcardsNote') await button.click();
      function check(i) {
        assert.equal(button.textContent, messages.flashcardsExport[i]);
        assert.equal(button.disabled, key === 'flashcardsEmpty' || key === 'flashcardsBusy');
        assert.equal(notice.textContent, messages[key][i].replace('{path}', path));
        assert.equal(notice.classList.contains('error'), key === 'flashcardsFailed');
      }
      check(0);
      config.resolve({ ui_lang: locale });
      await flush();
      check(column);
      if (request) {
        const repeat = button.click();
        assert.equal(writes, 1);
        pending.resolve(path);
        await request;
        await repeat;
        assert.equal(notice.textContent, messages.exported[column].replace('{path}', path));
        assert.equal(button.disabled, false);
      }
      assert.equal(reads, 1);
      assert.equal(writes, ['flashcardsEmpty', 'flashcardsNote'].includes(key) ? 0 : 1);
    });
  }
}

test('refresh while saving cannot attach a late error or success to a new queue', async () => {
  for (const fail of [false, true]) {
    const pending = Promise.withResolvers();
    let plan = queue(['first']), writes = 0;
    const { id, button, notice } = await openQueue(() => plan, () => {
      writes++;
      return pending.promise;
    });
    const saving = button.click();
    plan = fail ? queue(['second']) : queue([]);
    await id('rv-refresh').click();
    assert.equal(button.disabled, true);
    await button.click();
    assert.equal(writes, 1);
    if (fail) pending.reject(Error('synthetic'));
    else pending.resolve(path);
    await saving;
    assert.equal(notice.classList.contains('error'), false);
    assert.equal(notice.textContent, messages[fail ? 'flashcardsNote' : 'flashcardsEmpty'][0]);
    assert.equal(button.disabled, !fail);
  }
});

test('a click after UTC midnight reloads the queue without exporting stale words', async () => {
  let time = noon * 1000, reads = 0, writes = 0;
  const { button, notice } = await openQueue(() => ++reads === 1 ? queue(['old']) : queue([]),
    () => { writes++; return path; }, 'en', { now: () => time });
  time += 12 * 3600 * 1000;
  await button.click();
  assert.equal(reads, 2);
  assert.equal(writes, 0);
  assert.equal(notice.textContent, messages.flashcardsEmpty[0]);
});

test('a tag queue passes its filter and later-only list to the download command', async () => {
  const activity = { added: 0, reviewed: 0 };
  let args;
  const { id } = await start('index', {}, {
    vocabulary_stats: () => ({
      total: 2, due: 1, learning: 2, archived: 0, mastered: 0,
      today: activity, last_7: activity, last_30: activity,
      tags: { travel: { active: 1, due: 1, archived: 0, mastered: 0 } },
    }),
    echo_tag: () => queue(['ferry'], 0),
    export_review_flashcards: payload => { args = structuredClone(payload); return path; },
  }, undefined, undefined, { Date: class extends Date { static now() { return noon * 1000; } } });
  await id('lex-stats-open').click();
  await id('stats-tag-list').children[0].querySelector('.tag-review-start').click();
  assert.equal(id('rv-today').hidden, false);
  await id('queue-flashcards').click();
  assert.equal(args.tag, 'travel');
  assert.deepEqual(args.words, ['ferry']);
});

test('a new session ignores an old result even if the same snapshot was reused', async () => {
  const plan = queue(['first']), pending = Promise.withResolvers();
  const { id, button, notice } = await openQueue(() => plan, () => pending.promise);
  const request = button.click();
  await id('rv-refresh').click();
  pending.resolve(path);
  await request;
  assert.equal(notice.textContent, messages.flashcardsNote[0]);
  assert.equal(button.disabled, false);
});
