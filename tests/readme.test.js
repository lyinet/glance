const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

test('Localized README covers share the same text fields and link to the MIT license', () => {
  const pages = [
    ['README.en.md', 'en', 'hero.svg'],
    ['README.md', 'zh-CN', 'hero.zh-CN.svg'],
    ['README.zh-TW.md', 'zh-TW', 'hero.zh-TW.svg'],
  ];
  assert.match(read('LICENSE'), /^MIT License\n/);
  assert.match(read('src-tauri/Cargo.toml'), /^license = "MIT"$/m);
  let reference;
  for (const [page, locale, image] of pages) {
    const doc = read(page);
    const cover = doc.match(/<img src="([^"]+)" alt="([^"]+)"/);
    assert.equal(cover?.[1], `docs/assets/${image}`, page);
    assert.ok(doc.includes('](LICENSE)'), page);
    const svg = read(cover[1]);
    assert.ok(svg.includes(`lang="${locale}"`), page);
    const fields = [...svg.matchAll(/<(title|desc|text|tspan)\b([^>]*)>([^<]*)/g)];
    assert.ok(fields.some(([, tag]) => tag === 'text'), page);
    assert.ok(fields.every(([, , , value]) => value.trim()), page);
    const keys = fields.map(([, tag, attrs]) => tag + attrs);
    reference ??= keys;
    assert.deepEqual(keys, reference, page);
  }
});

test('daily review instructions name the localized controls, range, presets and success message', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraph = read(page).split('\n\n').find(p => p.includes(messages.reviewGoalMet[i]));
    assert.ok(paragraph, page);
    for (const key of ['reviewGoalEdit', 'save']) assert.ok(paragraph.includes('**' + messages[key][i] + '**'), key);
    assert.match(paragraph, /5\D+100\D+15\D+10\D+15\D+20\D+30/);
  }
});
