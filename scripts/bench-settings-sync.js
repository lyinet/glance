// Synthetic settings transfers using the production handlers and a simulated DOM.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');

if (process.argv.length !== 3 || !/^[0-9a-f]{12}$/.test(process.argv[2])) {
  console.error('Usage / 用法 / 用法  ./scripts/bench-settings.sh --compare');
  process.exit(2);
}
const sources = readFileSync(0, 'utf8').split('\0');
assert.ok(sources.length === 3 && sources.every(s => s.trim().length));
const before = { 'main.js': sources[0], 'lens.js': sources[1], 'lib/i18n.js': sources[2] };
const warmup = 10, samples = 51, batch = 16;
const clock = process.hrtime.bigint;

// Both versions use static HTML IDs. Keep the harness's linear node search
// out of repeated lookups, which are indexed in a webview.
function indexIds(document) {
  const query = document.querySelector.bind(document);
  const nodes = new Map();
  document.querySelector = selector => {
    if (!/^#[\w-]+$/.test(selector)) return query(selector);
    if (!nodes.has(selector)) nodes.set(selector, query(selector));
    return nodes.get(selector);
  };
}

const defaults = {
  ui_lang: 'en', target_lang: 'zh-CN', ocr_languages: ['auto'], translation_style: 'balanced',
  dictionary_mode: true, offline_dictionary_only: false, auto_collect: true,
  auto_copy: false, hide_on_blur: true, lens_interval_ms: 800,
  lens_font_size: 22, lens_show_src: true, lens_opacity: 0.9,
};

async function mainWindow(scripts, count, operation) {
  const profiles = Array.from({ length: count }, (_, i) => ({
    id: i ? String(i) : 'default', name: i ? 'Profile ' + i : 'Default profile',
    base_url: 'http://localhost:1234', model: 'local', temperature: 0.2,
  }));
  const state = { ...defaults, ...profiles[0], profiles, active_profile_id: 'default' };
  let current = defaults, preview, applied;
  const { id, form, locale, document } = await start('index', state, {
    preview_settings: () => preview,
    import_settings: args => { applied = args.preview; },
  }, undefined, scripts);
  indexIds(document);
  await id('btn-settings').click();
  const file = id('settings-file'), apply = id('settings-apply');
  const select = id('profile-select'), quick = id('profile-quick');
  file.files = [{ size: 2, text: async () => '{}' }];
  form.elements.model.value = 'draft';
  return async () => {
    const next = { ...current, ocr_languages: current.ocr_languages.slice() };
    if (operation === 'language') next.ui_lang = current.ui_lang === 'en' ? 'zh-TW' : 'en';
    if (operation === 'one') next.auto_copy = !current.auto_copy;
    preview = { current, incoming: next };
    applied = null;
    const options = [select.firstElementChild, quick.firstElementChild];
    const startPreview = clock();
    await file.onchange({ target: file });
    const elapsed = clock() - startPreview;
    if (operation === 'same') {
      assert.equal(id('settings-transfer-msg').textContent, messages.settingsSame[0]);
      assert.equal(id('settings-preview').hidden, true);
      assert.equal(applied, null);
      return Number(elapsed) / 1000;
    }
    assert.equal(id('settings-changes').children.length, 1);
    const startApply = clock();
    await apply.click();
    const time = clock() - startApply;
    assert.ok(applied === preview);
    assert.equal(form.elements.auto_copy.checked, next.auto_copy);
    assert.equal(form.elements.model.value, 'draft');
    assert.equal(locale(), next.ui_lang);
    const lang = next.ui_lang === 'en' ? 0 : 2;
    assert.equal(id('settings-transfer-msg').textContent, messages.settingsApplied[lang]);
    for (const [i, menu] of [select, quick].entries()) {
      assert.equal(menu.children.length, count);
      assert.equal(menu.firstElementChild.textContent, messages.defaultProfile[lang]);
      assert.equal(menu.firstElementChild === options[i], !scripts && operation === 'one');
    }
    current = next;
    return Number(time) / 1000;
  };
}

async function lensWindow(scripts, revert) {
  let callback, saves = 0, writes = 0;
  let saved = { font_size: 22, show_src: true, opacity: 0.9, interval_ms: 800 };
  const { id, window, document } = await start('lens', {}, {
    lens_get_prefs: () => saved,
    lens_save_prefs: ({ prefs }) => { saves++; saved = prefs; return saved; },
  }, undefined, scripts);
  indexIds(document);
  window.setTimeout = fn => { callback = fn; return 1; };
  window.clearTimeout = () => { callback = null; };
  window.localStorage.setItem = () => { writes++; };
  const style = {};
  document.documentElement.style.setProperty = (key, value) => { style[key] = value; };
  const bigger = id('b-bigger'), smaller = id('b-smaller');
  return async () => {
    saves = writes = 0;
    const t = clock();
    for (let i = 0; i < batch; i++) {
      if (revert) {
        bigger.click();
        smaller.click();
      } else {
        (i % 2 ? smaller : bigger).click();
      }
      const tick = callback;
      callback = null;
      await tick?.(); // Flush the timer without including the 350 ms wait.
    }
    const time = clock() - t;
    assert.equal(saves, !scripts && revert ? 0 : batch);
    assert.equal(writes, scripts ? batch * 3 : saves);
    assert.equal(saved.font_size, 22);
    assert.equal(saved.interval_ms, 800);
    assert.equal(style['--size'], '22px');
    return Number(time) / 1000 / batch;
  };
}

async function compare(label, fixture, ...args) {
  const old = await fixture(before, ...args);
  const live = await fixture(undefined, ...args);
  const a = [], b = [];
  for (let i = 0; i < warmup + samples; i++) {
    if (i % 2) b.push(await live());
    a.push(await old());
    if (!(i % 2)) b.push(await live());
  }
  const stats = times => {
    const sorted = times.slice(warmup).sort((x, y) => x - y);
    return [0.5, 0.95].map(p => sorted[Math.ceil(p * samples) - 1].toFixed(2)).join('/');
  };
  console.log(label, stats(a), '→', stats(b));
}

(async () => {
  console.log('µs p50/p95 ·', process.argv[2], '→ Worktree / 工作区 / 工作區 ·', warmup, '+', samples);
  await compare('Same preview / 相同预览 / 相同預覽', mainWindow, 1, 'same');
  await compare('Apply / 确认 / 確認 ×1', mainWindow, 1, 'one');
  await compare('Apply / 确认 / 確認 ×12', mainWindow, 12, 'one');
  await compare('Language / 语言 / 語言 ×1', mainWindow, 1, 'language');
  await compare('Lens size / 字幕字号 / 字幕字級', lensWindow, false);
  await compare('Lens revert / 改回原值 / 改回原值', lensWindow, true);
})();
