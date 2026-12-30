// Shared by the three webviews and the dependency-free Node tests.
(function (root) {
  'use strict';
  const messages = typeof module !== 'undefined' && module.exports
    ? require('./messages.js') : root.GlanceMessages;
  const locales = ['en', 'zh-CN', 'zh-TW'];
  const normalize = (code) => locales.includes(code) ? code : 'en';
  let column = 0;
  const bindingCache = new WeakMap();
  const hasOwn = Object.hasOwn;

  function lookup(key) {
    const row = messages[key];
    return row?.[column] ?? row?.[0] ?? key;
  }

  // A warm lookup only needs the active language and key. Cache catalog
  // fragments, never caller-supplied templates, arguments or rendered text.
  const formats = locales.map(() => new Map());
  function formatParts(key) {
    const cache = formats[column];
    return cache.get(key) ?? compileParts(key, cache);
  }

  function compileParts(key, cache) {
    const template = lookup(key);
    const parts = template.split(/(\{(\w+)\})/g);
    // Each triple stores the missing-field text, name and suffix. With one
    // slot we can reuse the entire template, including the prefix.
    if (parts.length === 4) parts[1] = template;
    else {
      for (let i = 1; i < parts.length; i += 3) parts[i] += parts[i + 2];
    }
    if (typeof key === 'string' && hasOwn(messages, key)) cache.set(key, parts);
    return parts;
  }

  function msg(key, values) {
    if (!values) return lookup(key);
    const parts = formatParts(key);
    if (parts.length === 4) {
      const name = parts[2];
      if (!hasOwn(values, name)) return parts[1];
      return parts[0] + String(values[name]) + parts[3];
    }
    let output = parts[0];
    for (let i = 1; i < parts.length; i += 3) {
      const name = parts[i + 1];
      if (hasOwn(values, name)) {
        const value = values[name];
        output += typeof value === 'string' ? value : String(value);
        output += parts[i + 2];
      } else output += parts[i];
    }
    return output;
  }

  // Build the same four selectors once. Each document keeps its own matches.
  const attributes = ['title', 'aria-label', 'placeholder', 'alt'].map(attr => {
    const marker = 'data-i18n-' + attr;
    return { attr, marker, selector: '[' + marker + ']' };
  });

  // Store each node, last known key and catalog row together. This avoids
  // allocating a separate object per binding on a document's first apply.
  const bindingStride = 3;
  function collectBindings(doc, selector) {
    const nodes = doc.querySelectorAll(selector);
    const count = nodes.length;
    const entries = new Array(count * bindingStride);
    for (let i = 0; i < count; i++) entries[i * bindingStride] = nodes[i];
    return entries;
  }

  // Fresh arrays have no cached keys. On later passes a missing marker can
  // still match an empty slot, so only reuse rows for known, non-null keys.
  function boundText(entries, i, key, fresh) {
    if (!fresh && key === entries[i + 1] && key != null) {
      const row = entries[i + 2];
      return row[column] ?? row[0] ?? key;
    }
    const row = messages[key];
    if (row && typeof key === 'string') {
      entries[i + 1] = key;
      entries[i + 2] = row;
    }
    return row?.[column] ?? row?.[0] ?? key;
  }

  function apply(code, doc = root.document) {
    column = locales.indexOf(normalize(code));
    if (!doc) return;
    const lang = locales[column];
    const sameLanguage = doc.documentElement.lang === lang;
    if (!sameLanguage) doc.documentElement.lang = lang;
    let bindings = bindingCache.get(doc);
    const fresh = !bindings;
    if (fresh) {
      const text = collectBindings(doc, '[data-i18n]');
      const attrs = [];
      for (const { attr, marker, selector } of attributes) {
        const entries = collectBindings(doc, selector);
        if (entries.length) attrs.push({ attr, marker, entries });
      }
      bindings = { text, attrs };
      bindingCache.set(doc, bindings);
    }
    // English HTML and repeated events often already match. Check the live
    // value on that path only, so changing languages doesn't add a DOM read per label.
    const text = bindings.text;
    for (let i = 0; i < text.length; i += bindingStride) {
      const node = text[i];
      const value = boundText(text, i, node.dataset.i18n, fresh);
      if (!sameLanguage || node.textContent !== value) node.textContent = value;
    }
    // Marker names are static, but controls can change the bound key at runtime.
    for (const { attr, marker, entries } of bindings.attrs) {
      for (let i = 0; i < entries.length; i += bindingStride) {
        const node = entries[i];
        const value = boundText(entries, i, node.getAttribute(marker), fresh);
        if (!sameLanguage || node.getAttribute(attr) !== value) node.setAttribute(attr, value);
      }
    }
  }

  // Subscribe before reading so a save during child window startup cannot be lost.
  async function followLanguage(render) {
    const { core, event } = root.__TAURI__;
    let changed = false;
    const update = (code) => { apply(code); render(); };
    await event.listen('ui-language', ({ payload }) => {
      changed = true;
      update(payload);
    }).catch(() => {});
    const initial = await core.invoke('get_ui_lang').catch(() => 'en');
    if (!changed) update(initial);
  }

  const providerPrefix = '接口错误: ';
  const errorPrefixes = [
    ['截图失败：', 'captureFailed', 'capture'], ['读取剪贴板失败：', 'clipboardFailed', 'clipboard'],
    ['Vision 识别失败: ', 'visionFailed', 'capture'],
  ];

  const profileErrors = new Set(['missingProfile', 'missingUrl', 'urlSpace', 'invalidUrl', 'urlControl', 'host', 'protocol']);
  const legacyErrors = new Map([...profileErrors, 'clipboardEmpty', 'keepProfile', 'missingRecord',
    'missingHome', 'missingWordEntry', 'emptyWord', 'longWord', 'invalidBackup', 'canceled']
    .map(key => [messages[key][1], key]));
  const httpErrors = new Map([
    ['400', { key: 'badRequest', action: 'settings' }],
    ['401', { key: 'authError', action: 'settings' }],
    ['403', { key: 'authError', action: 'settings' }],
    ['404', { key: 'notFound', action: 'settings' }],
    ['408', { key: 'timeout' }],
    ['429', { key: 'rateLimit' }],
  ]);
  const serviceError = { key: 'serviceError' };

  function errorLabel(key, field, value) {
    const parts = formatParts(key);
    if (parts.length === 1) return parts[0];
    // Status codes and details are strings. Cache only catalog fragments.
    if (parts.length === 4 && parts[2] === field) return parts[0] + value + parts[3];
    return msg(key, { [field]: value });
  }

  const namedStatus = /^(?:请求被拒绝|API Key 无效或权限不足|接口地址或模型不存在|服务端处理超时|请求太频繁或额度不足|服务端错误)（(\d{3})）/;
  const numericStatus = /^接口返回 (\d{3})(?=$|：| )/;

  // Cache only exact, argument-free native failures. A shared entry must
  // never retain a provider detail or let one caller change a later action.
  const fixedErrors = locales.map(() => ({
    dictionaryMiss: null, dictionaryMissing: null, dictionaryInvalid: null,
    translationUnavailable: null, translationIncomplete: null, requestFailed: null,
  }));

  // Match native identifiers and headings before localization. Provider details
  // are plain text and must never select a permission or settings action.
  function errorInfo(error) {
    const text = typeof error === 'string' ? error : String(error);
    const fixed = fixedErrors[column];
    switch (text) {
      case 'dictionaryMiss':
        return fixed.dictionaryMiss ??= Object.freeze({ text: msg('dictionaryMiss'), action: 'edit' });
      case 'dictionaryMissing':
        return fixed.dictionaryMissing ??= Object.freeze({ text: msg('dictionaryMissing'), action: 'settings' });
      case 'dictionaryInvalid':
        return fixed.dictionaryInvalid ??= Object.freeze({ text: msg('dictionaryInvalid'), action: 'settings' });
      case 'translationUnavailable':
        return fixed.translationUnavailable ??= Object.freeze({ text: msg('translationUnavailable') });
      case 'translationIncomplete':
        return fixed.translationIncomplete ??= Object.freeze({ text: msg('translationIncomplete') });
      case 'requestFailed':
        return fixed.requestFailed ??= Object.freeze({ text: msg('requestFailed') });
      case '文本超过 50,000 字上限，请分段翻译': return { text: msg('sourceTooLong'), action: 'edit' };
      case '接口地址不是合法的 URL': return { text: msg('invalidUrl'), action: 'settings' };
    }
    // Both patterns are anchored. Only the native heading selects an action.
    const status = namedStatus.exec(text) || numericStatus.exec(text);
    if (status) {
      const code = status[1];
      const { key, action } = httpErrors.get(code) ?? serviceError;
      return { text: locales[column] === 'zh-CN' ? text : errorLabel(key, 'status', code), action };
    }
    // Keep the whole provider detail out of the legacy map and recovery checks.
    if (text.startsWith(providerPrefix)) {
      return { text: errorLabel('providerError', 'error', text.slice(providerPrefix.length)), action: undefined };
    }
    const key = legacyErrors.get(text);
    if (key) {
      if (profileErrors.has(key)) return { text: msg(key), action: 'settings' };
      if (key === 'clipboardEmpty') return { text: msg(key), action: 'clipboard' };
      return { text: msg(key), action: key === 'canceled' ? 'cancel' : undefined };
    }
    // Native connection and idle timeouts need no recovery action. Keep the
    // original zh-CN detail and the older embedded shortcut diagnostic.
    if (text.startsWith('流式响应静默超时') || text.startsWith('连接超时')) {
      return { text: locales[column] === 'zh-CN' ? text : invalidShortcutLabel(text) ?? msg('timeout') };
    }
    if (text.startsWith('尚未获得「屏幕录制」权限')) return { text: msg('permissionHelp'), action: 'permission' };
    if (text.startsWith('没有识别到文字')) return { text: msg('noText'), action: 'noText' };
    for (const [prefix, id, action] of errorPrefixes) {
      if (text.startsWith(prefix)) return { text: errorLabel(id, 'error', text.slice(prefix.length)), action };
    }
    if (text.startsWith('明文 HTTP 会暴露')) return { text: msg('remoteHttp'), action: 'settings' };
    if (text.startsWith('还没有设置 API Key')) return { text: msg('checkProfile'), action: 'settings' };
    // Preserve native Simplified Chinese details on older commands.
    if (text.startsWith('TLS/证书')) return settingsIssue(text, msg('tlsError'));
    if (/^接口地址.*(凭|用户名)/.test(text)) return settingsIssue(text, msg('urlUser'));
    if (/^非本机.*HTTP/.test(text)) return settingsIssue(text, msg('remoteHttp'));
    if (/^(请先|未配置|尚未配置|没有配置|请在设置|请打开设置)/.test(text)) return settingsIssue(text, msg('checkProfile'));
    if (/^(接口没有返回|接口返回了空)/.test(text)) return settingsIssue(text, msg('emptyReply'));
    return { text: legacyErrorText(text) };
  }

  function settingsIssue(text, label) {
    return { text: locales[column] === 'zh-CN' ? text : label, action: 'settings' };
  }

  function invalidShortcutLabel(text) {
    const badKey = text.match(/的快捷键 (.+?) 不是有效/);
    if (badKey) return msg('invalidShortcut', { shortcut: badKey[1] });
  }

  function legacyErrorText(text) {
    if (text === 'missingHome') return msg('missingHome');
    if (text === 'historyCapacity') return msg('historyCapacity');
    if (text === 'historyStale') return msg('historyStale');
    if (text === 'historySaveFailed') return msg('historySaveFailed');
    if (text === 'historyExportFailed') return msg('historyExportFailed');
    if (text === '这个词不在遇见本里') return msg('missingWordEntry');
    if (text.startsWith('还没看到字幕')) return msg('noSubtitles');
    if (text === 'NSPasteboard 拒绝写入文本') return msg('copyFailed');
    if (text.startsWith('无效的回响评分 ')) return msg('invalidGrade');
    if (text.startsWith('无法打开系统设置（')) return msg('openSettingsFailed');
    if (['OCR 仅支持 macOS', '屏幕录制权限设置仅支持 macOS', 'Finder 定位仅支持 macOS',
      '剪贴板写入仅支持 macOS'].includes(text)) return msg('macOnly');
    if (locales[column] === 'zh-CN') return text;
    const shortcut = text.match(/^快捷键 (.+?) (注册失败|被重复设置)/);
    if (shortcut) return msg(shortcut[2] === '注册失败' ? 'shortcutFailed' : 'duplicateShortcut',
      { shortcut: shortcut[1] });
    const invalid = invalidShortcutLabel(text);
    if (invalid !== undefined) return invalid;
    if (/^(无法连接到服务|网络请求失败)/.test(text)) return msg('offline');
    if (/^(备份|解析备份)/.test(text)) return msg('invalidData');
    if (/^(接口响应超过|SSE 单行数据超过)/.test(text)) return msg('responseLimit');
    if (text.startsWith('HTTP 客户端初始化失败')) return msg('clientFailed');
    if (text.startsWith('报告数据不是有效的 PNG')) return msg('invalidImage');
    if (text.startsWith('报告图片超过')) return msg('imageLimit');
    return text;
  }

  const errorText = error => errorInfo(error).text;
  const api = { locales, normalize, msg, apply, followLanguage, errorText, errorInfo, get locale() { return locales[column]; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceI18n = api;
})(globalThis);
