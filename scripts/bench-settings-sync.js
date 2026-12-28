// Synthetic settings transfers using the production handlers and a simulated DOM.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { start, flush } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');

const self = process.argv[2] === '--self';
if (process.argv.length !== 3 || (!self && !/^[0-9a-f]{7,40}$/i.test(process.argv[2]))) {
  console.error('Usage / 用法 / 用法  ./scripts/bench-settings.sh [--compare [COMMIT] | --self]');
  process.exit(2);
}
let before;
if (!self) {
  const sources = readFileSync(0, 'utf8').split('\0');
  assert.ok(sources.length === 3 && sources.every(s => s.trim().length));
  before = { 'main.js': sources[0], 'lens.js': sources[1], 'lib/i18n.js': sources[2] };
}
// Multiples of six balance both execution orders for all three directions.
const warmup = 72, samples = 60, batch = 16;
const locales = ['en', 'zh-CN', 'zh-TW'];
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
  const active = profiles.at(-1);
  const state = { ...defaults, ...active, profiles, active_profile_id: active.id };
  let current = defaults, preview, applied;
  const { id, form, locale, document } = await start('index', state, {
    preview_settings: () => preview,
    import_settings: args => { applied = args.preview; },
  }, undefined, scripts);
  indexIds(document);
  await id('btn-settings').click();
  const file = id('settings-file'), apply = id('settings-apply'), discard = id('settings-discard');
  const menus = [id('profile-select'), id('profile-quick')];
  const options = menus.map(menu => [...menu.children]);
  const labels = locales.map((_, lang) => profiles.map((_, j) =>
    j ? messages.profileNumber[lang].replace('{number}', j) : messages.defaultProfile[lang]));
  file.files = [{ size: 2, text: async () => '{}' }];
  form.elements.model.value = 'draft';
  // Number inputs also expose a string through HTMLInputElement.value.
  form.elements.lens_interval_ms.value = String(defaults.lens_interval_ms);
  return async () => {
    const next = { ...current, ocr_languages: current.ocr_languages.slice() };
    if (operation === 'language') next.ui_lang = locales[(locales.indexOf(current.ui_lang) + 1) % locales.length];
    if (operation === 'one') next.auto_copy = !current.auto_copy;
    if (operation === 'options') {
      next.ui_lang = 'zh-TW';
      next.target_lang = 'ja';
      next.ocr_languages = ['fr-FR', 'zh-Hant', 'en-US', 'ja-JP'];
      next.translation_style = 'technical';
    }
    preview = { current, incoming: next };
    applied = null;
    // File selection and confirmation are separate UI events. Leave both
    // event-loop turns and all verification outside the handler timings.
    await flush();
    const startPreview = clock();
    await file.onchange({ target: file });
    const elapsed = clock() - startPreview;
    if (operation === 'same') {
      assert.equal(id('settings-transfer-msg').textContent, messages.settingsSame[0]);
      assert.equal(id('settings-preview').hidden, true);
      assert.equal(applied, null);
      return Number(elapsed) / 1000;
    }
    if (operation === 'options') {
      const changes = id('settings-changes');
      assert.equal(changes.children.length, 4);
      assert.ok(changes.textContent.includes('English → 繁體中文'));
      assert.ok(changes.textContent.includes(messages.zhCN[0] + ' → ' + messages.japanese[0]));
      const ocr = ['french', 'zhTW', 'english', 'japanese'].map(key => messages[key][0]);
      assert.ok(changes.textContent.includes(messages.ocrAuto[0] + ' → ' + ocr.join(', ')));
      assert.ok(changes.textContent.includes(messages.balanced[0] + ' → ' + messages.technical[0]));
      assert.equal(applied, null);
      assert.equal(locale(), current.ui_lang);
      // Count teardown as well, including clearing any reusable rows.
      await flush();
      const startDiscard = clock();
      discard.click();
      const cleanup = clock() - startDiscard;
      assert.equal(changes.children.length, 0);
      assert.equal(id('settings-preview').hidden, true);
      assert.ok(document.activeElement === id('settings-import'));
      return Number(elapsed + cleanup) / 1000;
    }
    assert.equal(id('settings-changes').children.length, 1);
    await flush();
    const startApply = clock();
    await apply.click();
    const time = clock() - startApply;
    assert.ok(applied === preview);
    assert.equal(form.elements.auto_copy.checked, next.auto_copy);
    assert.equal(form.elements.model.value, 'draft');
    assert.equal(locale(), next.ui_lang);
    const lang = locales.indexOf(next.ui_lang);
    assert.equal(id('settings-transfer-msg').textContent, messages.settingsApplied[lang]);
    assert.ok(document.activeElement === id('settings-import'));
    for (const [i, menu] of menus.entries()) {
      assert.equal(menu.value, active.id);
      assert.equal(menu.children.length, count);
      for (let j = 0; j < count; j++) {
        const option = menu.children[j];
        assert.equal(option.value, profiles[j].id);
        assert.equal(option.textContent, labels[lang][j]);
        if (!scripts) assert.ok(option === options[i][j]);
      }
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
    // Older baselines saved reversals and wrote all three appearance fields.
    if (scripts && writes === batch * 3) {
      assert.equal(saves, batch);
    } else {
      assert.equal(saves, revert ? 0 : batch);
      assert.equal(writes, saves);
    }
    assert.equal(saved.font_size, 22);
    assert.equal(saved.interval_ms, 800);
    assert.equal(style['--size'], '22px');
    return Number(time) / 1000 / batch;
  };
}

async function compare(label, fixture, ...args) {
  const versions = [before, undefined];
  const times = [[], []];
  // Reverse VM creation as well as execution order. In A/A mode both
  // independent windows load the worktree and run all the same checks.
  for (const first of [0, 1]) {
    const runs = [];
    runs[first] = await fixture(versions[first], ...args);
    runs[1 - first] = await fixture(versions[1 - first], ...args);
    for (let i = 0; i < warmup + samples; i++) {
      for (let j = 0; j < 2; j++) {
        const side = (first + i + j) % 2;
        const elapsed = await runs[side]();
        if (i >= warmup) times[side].push(elapsed);
      }
    }
  }
  const stats = values => {
    assert.equal(values.length, 2 * samples);
    values.sort((x, y) => x - y);
    return [0.5, 0.95].map(p => values[Math.ceil(p * values.length) - 1].toFixed(2)).join('/');
  };
  console.log(label, stats(times[0]), '→', stats(times[1]));
}

(async () => {
  const source = self ? 'A/A' : process.argv[2] + ' →';
  console.log('µs p50/p95 ·', source, 'Worktree / 工作区 / 工作區 · 2 × (' + warmup + ' + ' + samples + ')');
  await compare('Same preview / 相同预览 / 相同預覽', mainWindow, 1, 'same');
  await compare('Apply / 确认 / 確認 ×1', mainWindow, 1, 'one');
  await compare('Apply / 确认 / 確認 ×12', mainWindow, 12, 'one');
  await compare('Language / 语言 / 語言 ×1', mainWindow, 1, 'language');
  await compare('Language / 语言 / 語言 ×12', mainWindow, 12, 'language');
  await compare('Lens size / 字幕字号 / 字幕字級', lensWindow, false);
  await compare('Lens revert / 改回原值 / 改回原值', lensWindow, true);
  await compare('Preview + discard / 预览并取消 / 預覽並取消 ×4', mainWindow, 1, 'options');
})();
