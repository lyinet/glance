// Synthetic settings transfers using the production handlers and a simulated DOM.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { start, flush, read } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');

function stats(values) {
  values.sort((x, y) => x - y);
  return [0.5, 0.95].map(p => values[Math.ceil(p * values.length) - 1]);
}

function format(pair) {
  return pair.map(x => x.toFixed(2)).join('/');
}

function median(values) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function summarize(count) {
  const rounds = readFileSync(0, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rounds.length, count);
  const { header, cases } = rounds[0];
  assert.ok(typeof header === 'string' && header.trim());
  const labels = Object.keys(cases);
  assert.equal(labels.length, { 9: 14, 10: 20, 11: 24, 12: 25 }[count]);
  for (const round of rounds) {
    assert.equal(round.header, header);
    assert.deepEqual(Object.keys(round.cases), labels);
    for (const pair of Object.values(round.cases)) {
      assert.equal(pair.length, 2);
      for (const side of pair) {
        assert.equal(side.length, 2);
        assert.ok(side.every(Number.isFinite) && side[0] >= 0 && side[1] >= side[0]);
      }
    }
  }
  console.log(header, '· ×' + count + ' · B<A p50/p95');
  for (const label of labels) {
    const pairs = rounds.map(round => round.cases[label]);
    const medians = [0, 1].map(side => [0, 1].map(p => median(pairs.map(pair => pair[side][p]))));
    const wins = [0, 1].map(p => pairs.filter(([a, b]) => b[p] < a[p]).length);
    console.log([label, ...medians.map(format), wins.join('/')].join('\t'));
  }
}

const modes = new Map([['--nine', 9], ['--ten', 10], ['--eleven', 11], ['--twelve', 12]]);
const rounds = modes.get(process.argv[2]) ?? 0;
const multi = rounds > 0;
const fontOnly = process.argv[2] === '--font-size';
const modeIndex = fontOnly || multi ? 3 : 2;
if (!fontOnly && process.argv[modeIndex] === '--summarize' && process.argv.length === modeIndex + 1) {
  summarize(rounds || 9);
  return;
}
const cases = {};
const reverse = process.argv[modeIndex] === '--reverse';
const baseIndex = reverse ? modeIndex + 1 : modeIndex;
const base = process.argv[baseIndex];
const self = base === '--self';
if (process.argv.length !== baseIndex + 1 ||
    (self ? reverse : !/^[0-9a-f]{7,40}$/i.test(base))) {
  console.error('Usage / 用法 / 用法  ./scripts/bench-settings.sh [--compare [--reverse] [COMMIT] | --self | (--nine | --ten | --eleven | --twelve | --font-size) [COMMIT | --reverse [COMMIT] | --self]]');
  process.exit(2);
}
let before;
if (!self) {
  const sources = readFileSync(0, 'utf8').split('\0');
  assert.ok(sources.length === (fontOnly ? 1 : 3) && sources.every(s => s.trim().length));
  before = fontOnly ? { 'lens.js': sources[0] }
    : { 'main.js': sources[0], 'lens.js': sources[1], 'lib/i18n.js': sources[2] };
}
// Preload the same scripts on both sides, including for fresh windows.
// Keep the baseline flag separate so worktree checks stay strict in A/A.
const worktree = fontOnly ? { 'lens.js': read('lens.js') }
  : { 'main.js': read('main.js'), 'lens.js': read('lens.js'), 'lib/i18n.js': read('lib/i18n.js') };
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
  let current = operation === 'sameOcr'
    ? { ...defaults, ocr_languages: ['fr-FR', 'zh-Hant', 'en-US', 'ja-JP'] } : defaults;
  let preview, applied;
  const state = { ...current, ...active, profiles, active_profile_id: active.id };
  const { id, form, locale, document } = await start('index', state, {
    preview_settings: () => preview,
    import_settings: args => { applied = args.preview; },
  }, undefined, scripts ?? worktree);
  indexIds(document);
  const settings = id('btn-settings');
  await settings.click();
  const file = id('settings-file'), apply = id('settings-apply'), discard = id('settings-discard');
  const menus = [id('profile-select'), id('profile-quick')];
  const labels = locales.map((_, lang) => profiles.map((_, j) =>
    j ? messages.profileNumber[lang].replace('{number}', j) : messages.defaultProfile[lang]));
  file.files = [{ size: 2, text: async () => '{}' }];
  function prepareForm() {
    form.elements.model.value = 'draft';
    // Number inputs also expose a string through HTMLInputElement.value.
    form.elements.lens_interval_ms.value = String(current.lens_interval_ms);
    return menus.map(menu => [...menu.children]);
  }
  let options = prepareForm();
  return async () => {
    const next = { ...current, ocr_languages: current.ocr_languages.slice() };
    if (operation === 'reopen') {
      // Loading Settings again replaces the profile objects and both menus.
      // Time the first confirmation with this set of profiles, not the reload.
      Object.assign(state, current);
      await settings.click();
      await settings.click();
      for (const [i, menu] of menus.entries()) assert.notEqual(menu.firstElementChild, options[i][0]);
      assert.equal(form.elements.ui_lang.value, current.ui_lang);
      options = prepareForm();
    }
    if (operation === 'language' || operation === 'reopen') {
      next.ui_lang = locales[(locales.indexOf(current.ui_lang) + 1) % locales.length];
    }
    if (operation === 'one' || operation === 'draft' || operation === 'combined') next.auto_copy = !current.auto_copy;
    if (operation === 'opacity') next.lens_opacity = 0.75;
    if (operation === 'previewDraft') {
      next.target_lang = 'ja';
      form.elements.hide_on_blur.checked = !current.hide_on_blur;
    }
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
    if (operation === 'previewDraft') {
      assert.equal(id('settings-transfer-msg').textContent, messages.settingsDraft[0]);
      assert.equal(id('settings-preview').hidden, true);
      assert.equal(id('settings-changes').children.length, 0);
      assert.equal(form.elements.target_lang.value, current.target_lang);
      assert.equal(form.elements.hide_on_blur.checked, !current.hide_on_blur);
      assert.equal(form.elements.model.value, 'draft');
      assert.equal(applied, null);
      form.elements.hide_on_blur.checked = current.hide_on_blur;
      return Number(elapsed) / 1000;
    }
    if (operation === 'same' || operation === 'sameOcr') {
      assert.equal(id('settings-transfer-msg').textContent, messages.settingsSame[0]);
      assert.equal(id('settings-preview').hidden, true);
      assert.equal(id('settings-changes').children.length, 0);
      assert.equal(form.elements.ocr_languages.value, current.ocr_languages[0]);
      assert.equal(form.elements.model.value, 'draft');
      assert.equal(applied, null);
      return Number(elapsed) / 1000;
    }
    if (operation === 'opacity' || operation === 'options') {
      const changes = id('settings-changes');
      if (operation === 'opacity') {
        assert.equal(changes.children.length, 1);
        assert.equal(changes.textContent, messages.opacity[0] + '90% → 75%');
      } else {
        assert.equal(changes.children.length, 4);
        assert.ok(changes.textContent.includes('English → 繁體中文'));
        assert.ok(changes.textContent.includes(messages.zhCN[0] + ' → ' + messages.japanese[0]));
        const ocr = ['french', 'zhTW', 'english', 'japanese'].map(key => messages[key][0]);
        assert.ok(changes.textContent.includes(messages.ocrAuto[0] + ' → ' + ocr.join(', ')));
        assert.ok(changes.textContent.includes(messages.balanced[0] + ' → ' + messages.technical[0]));
      }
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
    if (operation === 'draft') form.elements.lens_interval_ms.value = '0800';
    await flush();
    const startApply = clock();
    await apply.click();
    const time = clock() - startApply;
    if (operation === 'draft') {
      assert.equal(applied, null);
      assert.equal(id('settings-transfer-msg').textContent, messages.settingsDraft[0]);
      assert.equal(id('settings-preview').hidden, true);
      assert.equal(id('settings-changes').children.length, 0);
      assert.equal(form.elements.auto_copy.checked, current.auto_copy);
      assert.equal(form.elements.lens_interval_ms.value, '0800');
      assert.ok(document.activeElement === id('settings-import'));
      form.elements.lens_interval_ms.value = String(current.lens_interval_ms);
      return Number(time) / 1000;
    }
    assert.ok(applied === preview);
    assert.equal(form.elements.auto_copy.checked, next.auto_copy);
    assert.equal(form.elements.model.value, 'draft');
    assert.equal(locale(), next.ui_lang);
    assert.equal(form.elements.ui_lang.value, next.ui_lang);
    const lang = locales.indexOf(next.ui_lang);
    assert.equal(id('settings-transfer-msg').textContent, messages.settingsApplied[lang]);
    assert.equal(apply.textContent, messages.settingsApply[lang]);
    assert.equal(id('lex-review').textContent, messages.echo[lang] + ' 2');
    assert.equal(id('btn-speak-translation').title, messages.speakTranslationTip[lang]);
    assert.equal(id('key-hint').textContent, messages.localHint[lang]);
    assert.equal(id('hotkey-capture-record').textContent, messages.hotkeyRecord[lang]);
    assert.ok(id('diag-stats').textContent.includes(messages.totalTranslations[lang].replace('{count}', 0)));
    assert.equal(menus[1].getAttribute('aria-label'), messages.quickLabel[lang]);
    assert.ok(document.activeElement === id('settings-import'));
    for (const [i, menu] of menus.entries()) {
      assert.equal(menu.value, active.id);
      assert.equal(menu.children.length, count);
      for (let j = 0; j < count; j++) {
        const option = menu.children[j];
        assert.equal(option.value, profiles[j].id);
        assert.equal(option.textContent, labels[lang][j]);
        // Exercise the same identity check on both sides. Historical revisions
        // may rebuild menus, while the worktree must reuse their options.
        assert.ok(option === options[i][j] || scripts);
      }
    }
    current = next;
    // Sum paired handler timings before computing percentiles.
    return Number(operation === 'combined' ? elapsed + time : time) / 1000;
  };
}

async function lensWindow(scripts, action) {
  const revert = action === 'revert', limit = action === 'limit', duringSave = action === 'duringSave';
  const sweep = action === 'sweep';
  const steps = sweep ? 11 : action === 'burst' ? 4 : 1;
  const spacing = sweep ? 30 : 50;
  const startSize = limit ? 36 : sweep ? 14 : 22;
  const initial = Object.freeze({ font_size: startSize, show_src: true, opacity: 0.9, interval_ms: 800 });
  let callback, scheduled, saves, writes, styles, lastSize, saved = initial;
  let now = 0, due, expectedSave, invalidSaves, overlaps;
  const { id, window, document } = await start('lens', {}, {
    lens_get_prefs: () => saved,
    lens_save_prefs: ({ prefs }) => {
      const size = saves % 2 === 0 ? startSize + 2 * steps : startSize;
      if (now !== expectedSave || prefs.font_size !== size) invalidSaves++;
      saves++;
      saved = prefs;
      return saved;
    },
  }, undefined, scripts ?? worktree);
  indexIds(document);
  window.performance = { now: () => now };
  window.setTimeout = (fn, delay) => {
    if (callback) overlaps++;
    due = now + delay;
    callback = fn;
    return ++scheduled;
  };
  window.clearTimeout = id => { if (id === scheduled) callback = null; };
  function tick() {
    const fn = callback;
    callback = null;
    now = due;
    return fn();
  }
  // Check the exact key and canonical string, including while a newer preview is visible.
  const expectedSizes = [String(startSize + 2 * steps), String(startSize)];
  window.localStorage.setItem = (key, value) => {
    if (fontOnly && (key !== 'lens-size' || value !== expectedSizes[writes % 2])) invalidSaves++;
    writes++;
  };
  document.documentElement.style.setProperty = (key, value) => {
    if (key === '--size') { styles++; lastSize = value; }
  };
  const bigger = id('b-bigger'), smaller = id('b-smaller');
  return async () => {
    scheduled = saves = writes = styles = invalidSaves = overlaps = 0;
    let extraTicks = 0;
    const t = clock();
    for (let i = 0; i < batch; i++) {
      if (revert) {
        bigger.click();
        smaller.click();
      } else {
        const button = limit || i % 2 === 0 ? bigger : smaller;
        for (let step = 0; step < steps; step++) {
          if (step) now += spacing;
          button.click();
        }
      }
      expectedSave = now + 350;
      if (duringSave) {
        const saving = tick();
        bigger.click();
        smaller.click();
        await saving;
        // Older versions still wake up once after the reply confirmed the preview.
        if (callback) {
          extraTicks++;
          await tick();
        }
      } else if (callback || !fontOnly) {
        // Count both wake-ups in bursts, keeping one await per full settings operation.
        const result = callback && tick();
        await (callback ? tick() : result);
      }
    }
    const time = clock() - t;
    // Older baselines saved reversals and wrote all three appearance fields.
    if (!fontOnly && scripts && writes === batch * 3) {
      assert.equal(saves, batch);
    } else {
      assert.equal(saves, revert || limit ? 0 : batch);
      assert.equal(writes, saves);
    }
    if (fontOnly) {
      const changes = limit ? 0 : duringSave ? 3 : steps;
      assert.equal(styles, batch * (revert ? 2 : changes));
      assert.equal(invalidSaves, 0);
      assert.equal(overlaps, 0);
      assert.ok(!callback);
      // Legacy baselines may restart on each edit or even arm a clean reversal.
      const timers = batch * Math.min(changes, 2);
      const legacyTimers = batch * (revert ? 2 : changes);
      if (!scripts || scheduled !== legacyTimers) assert.equal(scheduled, timers);
      if (!scripts) assert.equal(extraTicks, 0);
    }
    assert.deepEqual({ ...saved }, initial);
    if (!limit) assert.equal(lastSize, initial.font_size + 'px');
    return Number(time) / 1000 / batch;
  };
}

// Reopening Settings reuses the document. A fresh English window also pays
// the initial cost of finding and binding the localized controls on import.
function firstLanguage(scripts) {
  return async () => {
    const confirm = await mainWindow(scripts, 12, 'language');
    return confirm();
  };
}

async function compare(label, fixture, ...args) {
  const [warm, count] = fixture === firstLanguage ? [3, 12] : [warmup, samples];
  // Only the historical scripts get the compatibility exceptions, even on the right.
  const versions = reverse ? [undefined, before] : [before, undefined];
  const times = [[], []];
  // Compare the same execution position on both sides, using existing samples.
  // Each position contains both VM creation orders and all three locale changes.
  const [profiles, operation] = args;
  const split = (multi && (operation === 'reopen' || (operation === 'language' && profiles === 1))) ||
    (rounds >= 10 && (operation === 'same' || (operation === 'one' && profiles === 12))) ||
    (rounds >= 11 && operation === 'one' && profiles === 1);
  const positions = split ? [[[], []], [[], []]] : null;
  // Reverse VM creation as well as execution order. In A/A mode both
  // independent windows load the worktree and run all the same checks.
  for (const first of [0, 1]) {
    const runs = [];
    runs[first] = await fixture(versions[first], ...args);
    runs[1 - first] = await fixture(versions[1 - first], ...args);
    for (let i = 0; i < warm + count; i++) {
      for (let j = 0; j < 2; j++) {
        const side = (first + i + j) % 2;
        const elapsed = await runs[side]();
        if (i >= warm) {
          times[side].push(elapsed);
          if (positions) positions[j][side].push(elapsed);
        }
      }
    }
  }
  for (const side of times) assert.equal(side.length, 2 * count);
  const sampling = fixture === firstLanguage ? ' · 2 × (' + warm + ' + ' + count + ')' : '';
  const pair = times.map(stats);
  if (!multi) return console.log(label + sampling, format(pair[0]), '→', format(pair[1]));
  cases[label + sampling] = pair;
  if (positions) {
    for (const group of positions) for (const side of group) assert.equal(side.length, count);
    cases[label + ' · First / 先测 / 先測'] = positions[0].map(stats);
    cases[label + ' · Second / 后测 / 後測'] = positions[1].map(stats);
  }
}

(async () => {
  const local = 'Worktree / 工作区 / 工作區';
  const source = self ? 'A/A ' + local : reverse ? local + ' → ' + base : base + ' → ' + local;
  const header = 'µs p50/p95 · ' + source + ' · 2 × (' + warmup + ' + ' + samples + ')';
  if (!multi) console.log(header);
  if (fontOnly) {
    await compare('Single / 单次 / 單次', lensWindow, 'single');
    await compare('Burst ×4 / 连点四次 / 連按四次', lensWindow, 'burst');
    await compare('Full range ×11 / 全程连点十一次 / 全程連按十一次', lensWindow, 'sweep');
    await compare('Revert / 改回原值 / 改回原值', lensWindow, 'revert');
    await compare('At maximum / 已达上限 / 已達上限', lensWindow, 'limit');
    await compare('Revert during save / 保存中改回 / 儲存中改回', lensWindow, 'duringSave');
    return;
  }
  await compare('Same preview / 相同预览 / 相同預覽', mainWindow, 1, 'same');
  await compare('Apply / 确认 / 確認 ×1', mainWindow, 1, 'one');
  await compare('Apply / 确认 / 確認 ×12', mainWindow, 12, 'one');
  await compare('Language / 语言 / 語言 ×1', mainWindow, 1, 'language');
  await compare('Language / 语言 / 語言 ×12', mainWindow, 12, 'language');
  await compare('Lens size / 字幕字号 / 字幕字級', lensWindow, 'single');
  await compare('Lens revert / 改回原值 / 改回原值', lensWindow, 'revert');
  await compare('Preview + discard / 预览并取消 / 預覽並取消 ×4', mainWindow, 1, 'options');
  await compare('Language after reopening / 重开后切换语言 / 重開後切換語言 ×12', mainWindow, 12, 'reopen');
  await compare('First language change / 新窗首次切换语言 / 新視窗首次切換語言 ×12', firstLanguage);
  if (rounds >= 10) {
    await compare('Same OCR order / 相同识别顺序 / 相同辨識順序 ×4', mainWindow, 1, 'sameOcr');
    await compare('Draft at confirmation / 确认时有草稿 / 確認時有草稿 ×12', mainWindow, 12, 'draft');
  }
  if (rounds >= 11) {
    await compare('Draft at preview / 预览时有草稿 / 預覽時有草稿 ×1', mainWindow, 1, 'previewDraft');
    await compare('Preview + apply / 预览并确认 / 預覽並確認 ×1', mainWindow, 1, 'combined');
  }
  if (rounds >= 12) {
    await compare('Opacity preview + discard / 透明度预览并取消 / 透明度預覽並取消', mainWindow, 1, 'opacity');
  }
  if (multi) console.log(JSON.stringify({ header, cases }));
})();
