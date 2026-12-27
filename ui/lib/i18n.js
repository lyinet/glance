// Shared by the three webviews and the dependency-free Node tests.
(function (root) {
  'use strict';
  const messages = typeof module !== 'undefined' && module.exports
    ? require('./messages.js') : root.GlanceMessages;
  const locales = ['en', 'zh-CN', 'zh-TW'];
  const normalize = (code) => locales.includes(code) ? code : 'en';
  let locale = 'en';

  // Substitute once. Values may be arbitrary text from a document or a profile.
  function msg(key, values = {}) {
    const row = messages[key];
    const template = row?.[locales.indexOf(locale)] ?? row?.[0] ?? key;
    return template.replace(/\{(\w+)\}/g, (match, name) =>
      Object.hasOwn(values, name) ? String(values[name]) : match);
  }

  function apply(code, doc = root.document) {
    locale = normalize(code);
    if (!doc) return;
    doc.documentElement.lang = locale;
    for (const node of doc.querySelectorAll('[data-i18n]')) {
      node.textContent = msg(node.dataset.i18n);
    }
    for (const attr of ['title', 'aria-label', 'placeholder', 'alt']) {
      const marker = 'data-i18n-' + attr;
      for (const node of doc.querySelectorAll('[' + marker + ']')) {
        node.setAttribute(attr, msg(node.getAttribute(marker)));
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

  // Legacy commands return text. Only classify known application errors, never
  // translate a success payload, OCR text, a wordbook entry or a provider reply.
  function errorText(error) {
    const text = String(error);
    if (text === 'dictionaryMiss') return msg('dictionaryMiss');
    if (text === 'dictionaryMissing') return msg('dictionaryMissing');
    if (text === 'dictionaryInvalid') return msg('dictionaryInvalid');
    if (text === 'translationUnavailable') return msg('translationUnavailable');
    if (text === 'translationIncomplete') return msg('translationIncomplete');
    if (text === 'missingHome') return msg('missingHome');
    if (text === 'historyExportFailed') return msg('historyExportFailed');
    const exact = ['clipboardEmpty', 'missingProfile', 'keepProfile', 'missingRecord',
      'missingHome', 'missingWordEntry', 'emptyWord', 'longWord', 'invalidBackup', 'canceled',
      'missingUrl', 'urlSpace', 'invalidUrl', 'urlControl', 'host', 'protocol'];
    const key = exact.find((id) => messages[id][1] === text);
    if (key) return msg(key);
    if (text.startsWith('尚未获得「屏幕录制」权限')) return msg('permissionHelp');
    if (text === '这个词不在遇见本里') return msg('missingWordEntry');
    if (text.startsWith('没有识别到文字')) return msg('noText');
    if (text.startsWith('还没看到字幕')) return msg('noSubtitles');
    if (text.startsWith('截图失败：')) return msg('captureFailed', { error: text.slice(5) });
    if (text.startsWith('读取剪贴板失败：')) return msg('clipboardFailed', { error: text.slice(8) });
    if (locale === 'zh-CN') return text;
    const status = text.match(/^(?:[^（\n]{1,28}（|接口返回 )(\d{3})(?:）|$| )/);
    if (status) {
      const code = status[1];
      return msg(({ 400: 'badRequest', 401: 'authError', 403: 'authError', 404: 'notFound',
        408: 'timeout', 429: 'rateLimit' })[code] || 'serviceError', { status: code });
    }
    const shortcut = text.match(/^快捷键 (.+?) (注册失败|被重复设置)/);
    if (shortcut) return msg(shortcut[2] === '注册失败' ? 'shortcutFailed' : 'duplicateShortcut',
      { shortcut: shortcut[1] });
    const badKey = text.match(/的快捷键 (.+?) 不是有效/);
    if (badKey) return msg('invalidShortcut', { shortcut: badKey[1] });
    if (/^(连接超时|流式响应静默超时)/.test(text)) return msg('timeout');
    if (/^(无法连接到服务|网络请求失败)/.test(text)) return msg('offline');
    if (text.startsWith('TLS/证书')) return msg('tlsError');
    if (/^接口地址.*(凭|用户名)/.test(text)) return msg('urlUser');
    if (/^非本机.*HTTP/.test(text)) return msg('remoteHttp');
    if (/^(备份|解析备份)/.test(text)) return msg('invalidData');
    if (/^(请先|未配置|尚未配置|没有配置|请在设置|请打开设置)/.test(text)) return msg('checkProfile');
    if (/^(接口没有返回|接口返回了空)/.test(text)) return msg('emptyReply');
    if (/^(接口响应超过|SSE 单行数据超过)/.test(text)) return msg('responseLimit');
    if (text.startsWith('HTTP 客户端初始化失败')) return msg('clientFailed');
    if (text.startsWith('报告数据不是有效的 PNG')) return msg('invalidImage');
    if (text.startsWith('报告图片超过')) return msg('imageLimit');
    return text;
  }

  const api = { locales, normalize, msg, apply, followLanguage, errorText, get locale() { return locale; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceI18n = api;
})(globalThis);
