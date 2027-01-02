// Exercise the scripts used by Tauri without loading a user profile or external service.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read, attrs, flush, start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const i18n = require('../ui/lib/i18n.js');
const H = require('../ui/lib/helpers.js');
const pages = ['index', 'lens', 'selector'];

const params = value => [...value.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
const markers = ['title', 'aria-label', 'alt', 'placeholder'];
const autonyms = new Map([['en', 'English'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文']]);
const providers = new Map([['openai', 'OpenAI'], ['deepseek', 'DeepSeek'], ['ollama', 'Ollama']]);

function invariant(tag, a, text) {
  return (tag === 'kbd' && ['⌘E', '⌘C', 'Esc', 'Tab'].includes(text))
    || (tag === 'option' && a.lang === a.value && autonyms.get(a.lang) === text)
    || (tag === 'button' && providers.get(a['data-preset']) === text)
    || (tag === 'button' && ((a.id === 'b-smaller' && text === 'A−') || (a.id === 'b-bigger' && text === 'A+')));
}

// The three pages are plain HTML. Check text after closing tags as well as the
// first child. A textContent marker on a parent would erase its child controls.
function auditPage(html, page, used = new Set()) {
  const stack = [];
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  const decode = s => s.replace(/&(amp|quot|apos|lt|gt|#\d+|#[xX][\da-fA-F]+);/g,
    (_, code) => code[0] === '#' ? String.fromCodePoint(Number(code.slice(1).replace(/^x/i, '0x'))) : entities[code]);
  const staticKey = (key, where) => {
    assert.ok(Object.hasOwn(messages, key), where + ' unknown message ' + key);
    assert.equal(params(messages[key][0]).length, 0, where + ' needs interpolation');
  };
  const check = (key, text, where) => {
    staticKey(key, where);
    used.add(key);
    assert.ok(text != null && decode(text) === messages[key][0], where + ' English fallback ' + key);
  };
  const source = html.replace(/<!--[\s\S]*?-->|<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  for (const [token] of source.matchAll(/<(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g)) {
    if (token.startsWith('<!')) continue;
    if (token.startsWith('</')) {
      const parent = stack.pop();
      assert.equal(parent?.tag, token.slice(2, -1).trim().toLowerCase(), page);
      if (parent.key != null) check(parent.key, parent.text.trim(), parent.where);
    } else if (token.startsWith('<')) {
      const tag = token.match(/^<([\w-]+)/)[1].toLowerCase();
      const a = Object.create(null);
      const attrs = /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      for (const [, raw, double, single, bare] of token.matchAll(attrs)) {
        const name = raw.toLowerCase();
        assert.ok(!Object.hasOwn(a, name), page + ' duplicate attribute ' + name);
        a[name] = double ?? single ?? bare ?? '';
      }
      const where = page + ' ' + (a.id || tag);
      assert.equal(stack.at(-1)?.key, undefined, where + ' inside translated text');
      // Search keywords must work without parameters and must not hide unused UI rows.
      if ('data-setting' in a) {
        for (const key of a['data-setting'].split(/\s+/)) staticKey(key, where + ' data-setting');
      }
      for (const name of Object.keys(a).filter(k => k.startsWith('data-i18n'))) {
        assert.ok(name === 'data-i18n' || markers.some(attr => name === 'data-i18n-' + attr), where + ' invalid marker');
      }
      for (const attr of markers) {
        const key = a['data-i18n-' + attr];
        if (key != null || /\p{L}/u.test(decode(a[attr] || ''))) check(key, a[attr], where + ' ' + attr);
      }
      // These attributes expose copy but apply() cannot translate them. Leave
      // form data and identifier references such as aria-labelledby alone.
      const unsupported = ['aria-description', 'aria-valuetext', 'aria-roledescription', 'aria-placeholder',
        'aria-braillelabel', 'aria-brailleroledescription'];
      if (tag === 'input' && /^(button|submit|reset)$/i.test(decode(a.type || ''))) unsupported.push('value');
      if (['option', 'optgroup', 'track'].includes(tag)) unsupported.push('label');
      for (const attr of unsupported) {
        if (attr in a) assert.doesNotMatch(decode(a[attr]), /\p{L}/u, where + ' untranslated ' + attr);
      }
      if (token.endsWith('/>') || /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/.test(tag)) {
        assert.equal(a['data-i18n'], undefined, where);
      } else {
        stack.push({ tag, a, where, key: a['data-i18n'], text: '' });
      }
    } else if (token.trim()) {
      const parent = stack.at(-1);
      if (parent.key != null) parent.text += token;
      else if (/\p{L}/u.test(decode(token))) {
        assert.ok(invariant(parent.tag, parent.a, token.trim()), parent.where + ' unmarked text');
      }
    }
  }
  assert.equal(stack.length, 0, page);
}

test('three complete locales, matching parameters and literal substitution for every row', (t) => {
  t.after(() => i18n.apply('en'));
  assert.equal(Object.getPrototypeOf(messages), null);
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.equal(i18n.msg(name), name);
    assert.equal(i18n.msg(name, { count: 1 }), name);
  }
  assert.deepEqual(i18n.locales, [...autonyms.keys()]);
  const keys = [...read('lib/messages.js').matchAll(/^    (\w+): \[/gm)].map(m => m[1]);
  assert.deepEqual(keys, Object.keys(messages), 'duplicate or malformed key');
  for (const [key, row] of Object.entries(messages)) {
    assert.equal(row.length, i18n.locales.length, key);
    const names = params(row[0]);
    const args = Object.fromEntries(names.map(name => [name, '$&{' + name + '}']));
    for (const [i, code] of i18n.locales.entries()) {
      const value = row[i];
      assert.ok(value.trim() && value === value.trim(), key);
      assert.deepEqual(params(value), names, key);
      assert.doesNotMatch(value.replace(/\{\w+\}/g, ''), /[{}]/, key);
      if (i === 0) assert.doesNotMatch(value, /\p{Script=Han}/u, key);
      else assert.notEqual(value, row[0], key);
      i18n.apply(code);
      assert.equal(i18n.msg(key, args), value.replace(/\{(\w+)\}/g, (_, n) => args[n]), key);
    }
  }
});

test('word parts examples pair the English sentence with both Chinese translations', () => {
  const examples = Object.keys(messages).filter(key => /^part[A-Z]\w*Example$/.test(key));
  assert.equal(examples.length, 36);
  for (const key of examples) {
    const hint = key.slice(0, -'Example'.length);
    assert.ok(messages[hint], hint);
    const [english, ...translated] = messages[key];
    assert.ok(english.toLowerCase().includes(hint.slice('part'.length).toLowerCase()), key);
    for (const line of translated) {
      assert.ok(line.startsWith(english), key);
      assert.match(line.slice(english.length), /\p{Script=Han}/u, key);
    }
  }
});

test('reusing templates never reuses values, interpolates inherited fields or expands user text', (t) => {
  t.after(() => i18n.apply('en'));
  const args = Object.create({ total: 'inherited' });
  for (const i of [0, 1, 2, 0]) {
    i18n.apply(i18n.locales[i]);
    const template = messages.histCount[i];
    for (const value of [0, false, null, undefined, '', '$& {total} <b>示例</b>', Symbol('n')]) {
      args.count = value;
      assert.equal(i18n.msg('histCount', args), template.replace('{count}', () => String(value)));
      assert.equal(i18n.msg('histCount'), template);
    }
    const other = Object.assign(Object.create(null), { count: 4, total: 9 });
    assert.equal(i18n.msg('histCount', other), template.replace('{count}', '4').replace('{total}', '9'));
  }
  let calls = 0;
  const dynamic = { get name() { return ++calls; } };
  assert.equal(i18n.msg('{name}/{name} {unknown}', dynamic), '1/2 {unknown}');
  assert.equal(i18n.msg('switched', dynamic), messages.switched[0].replace('{name}', '3'));
  assert.equal(i18n.msg('switched', dynamic), messages.switched[0].replace('{name}', '4'));
});

test('warm catalog lookups keep each language, missing fields and literal templates independent', (t) => {
  t.after(() => i18n.apply('en'));
  const args = Object.create({ count: 99 });
  for (const i of [2, 0, 1, 2, 1, 0]) {
    i18n.apply(i === 0 ? 'unknown' : i18n.locales[i]);
    args.total = '未替换 $& {count} ' + i;
    const partial = messages.histCount[i].replace('{total}', () => args.total);
    assert.equal(i18n.msg('histCount', args), partial);
    args.count = 0;
    assert.equal(i18n.msg('histCount', args), messages.histCount[i]
      .replace('{count}', '0').replace('{total}', () => args.total));
    delete args.count;
    assert.equal(i18n.msg('histCount', args), partial);
    assert.equal(i18n.msg('histCount'), messages.histCount[i]);
    assert.equal(i18n.msg('{total}: {count}', args), args.total + ': {count}');
    assert.equal(i18n.msg('show', args), messages.show[i]);
  }
});

test('missing slots keep adjacent literals and read only supplied values in display order', (t) => {
  t.after(() => i18n.apply('en'));
  const reads = [];
  const args = Object.create({ get b() { throw new Error('inherited value'); } });
  Object.defineProperties(args, {
    a: { get() { reads.push('a'); return reads.length; } },
    c: { get() { reads.push('c'); return '$&{b}'; } },
  });
  assert.equal(i18n.msg('{b}{a}:{b} / {c}{a}{b}!', args), '{b}1:{b} / $&{b}3{b}!');
  assert.deepEqual(reads, ['a', 'c', 'a']);
  for (const i of [0, 1, 2, 0]) {
    i18n.apply(i18n.locales[i]);
    for (const [key, row] of Object.entries(messages)) {
      const names = [...new Set(params(row[i]))];
      if (!names.length) continue;
      for (let mask = 0; mask < 2 ** names.length; mask++) {
        const values = Object.create(null);
        names.forEach((name, j) => {
          if (mask & (1 << j)) values[name] = '$&{' + name + '}' + mask;
        });
        const expected = row[i].replace(/\{(\w+)\}/g,
          (slot, name) => Object.hasOwn(values, name) ? values[name] : slot);
        assert.equal(i18n.msg(key, values), expected, key);
      }
    }
  }
});

test('one-slot messages preserve the template and only read a supplied field once', (t) => {
  t.after(() => i18n.apply('en'));
  const args = Object.create({ get name() { assert.fail('inherited name'); } });
  let reads = 0;
  for (const column of [0, 1, 2, 0]) {
    i18n.apply(i18n.locales[column]);
    const template = messages.switched[column];
    assert.equal(i18n.msg('switched', args), template);
    for (const value of [0, false, '', null, undefined, Symbol('name'), '$&{name}']) {
      const before = reads;
      Object.defineProperty(args, 'name', { configurable: true, get() { reads++; return value; } });
      assert.equal(i18n.msg('switched', args), template.replace('{name}', () => String(value)));
      assert.equal(reads, before + 1);
    }
    delete args.name;
    assert.equal(i18n.msg('switched', args), template);
  }
});

test('cached page bindings re-read changed text and attribute keys on each document', (t) => {
  t.after(() => i18n.apply('en'));
  function page() {
    let writes = 0, text;
    const node = {
      dataset: { i18n: 'show' },
      get textContent() { return text; },
      set textContent(value) { writes++; text = value; },
      getAttribute(marker) { return this[marker]; },
      setAttribute(attr, value) { writes++; this[attr] = value; },
    };
    for (const attr of markers) node['data-i18n-' + attr] = 'show';
    const queries = [];
    const doc = {
      documentElement: {},
      querySelectorAll(selector) {
        queries.push(selector);
        return selector === '[data-i18n]' || selector.slice(1, -1) in node ? [node] : [];
      },
    };
    i18n.apply('en', doc);
    return { node, doc, queries, get writes() { return writes; } };
  }
  const first = page(), second = page();
  first.node.dataset.i18n = 'hide';
  for (const [i, attr] of markers.entries()) first.node['data-i18n-' + attr] = i % 2 ? 'hide' : 'cancel';
  for (const code of ['zh-CN', 'zh-TW', 'unknown']) {
    const column = i18n.locales.indexOf(i18n.normalize(code));
    i18n.apply(code, first.doc);
    assert.equal(first.doc.documentElement.lang, i18n.locales[column]);
    assert.equal(first.node.textContent, messages.hide[column]);
    for (const [i, attr] of markers.entries()) {
      assert.equal(first.node[attr], messages[i % 2 ? 'hide' : 'cancel'][column]);
      assert.equal(second.node[attr], messages.show[0]);
    }
    assert.equal(first.queries.length, markers.length + 1);
    assert.equal(second.node.textContent, messages.show[0]);
  }
  const writes = first.writes;
  i18n.apply('en', first.doc);
  assert.equal(first.writes, writes);
  first.node.dataset.i18n = 'show';
  first.node.title = 'stale';
  i18n.apply('en', first.doc);
  assert.equal(first.writes, writes + 2);
  assert.equal(first.node.textContent, messages.show[0]);
  assert.equal(first.node.title, messages.cancel[0]);

  // An unknown or removed marker must never reuse the preceding translation.
  for (const key of ['unknown', 'constructor', '__proto__', null, 'show', 'hide', 'show']) {
    first.node.dataset.i18n = key ?? undefined;
    first.node['data-i18n-title'] = key;
    for (const code of ['zh-TW', 'zh-TW', 'zh-CN', 'unknown']) {
      i18n.apply(code, first.doc);
      assert.equal(first.node.textContent, i18n.msg(key ?? undefined));
      assert.equal(first.node.title, i18n.msg(key));
      assert.equal(second.node.title, messages.show[0]);
    }
  }
  assert.equal(first.queries.length, markers.length + 1);
});

test('neighbouring bindings keep independent keys across the first refresh and marker removal', (t) => {
  t.after(() => i18n.apply('en'));
  const nodes = ['show', 'hide', 'cancel'].map(i18n => ({
    dataset: { i18n },
    getAttribute(name) { return this[name] ?? null; },
    setAttribute(name, value) { this[name] = value; },
  }));
  const [first, middle, last] = nodes;
  first['data-i18n-title'] = 'cancel';
  last['data-i18n-title'] = 'show';
  const queried = new Set();
  const doc = {
    documentElement: { lang: 'en' },
    querySelectorAll(selector) {
      assert.ok(!queried.has(selector), selector);
      queried.add(selector);
      return selector === '[data-i18n]' ? nodes : nodes.filter(n => selector.slice(1, -1) in n);
    },
  };
  function check(code, keys) {
    i18n.apply(code, doc);
    const actual = [...nodes.map(n => n.textContent), first.title, last.title];
    assert.deepEqual(actual, keys.map(key => i18n.msg(key)));
  }
  check('en', ['show', 'hide', 'cancel', 'cancel', 'show']);
  middle.dataset.i18n = 'unknown';
  delete first['data-i18n-title'];
  last['data-i18n-title'] = 'hide';
  check('zh-CN', ['show', 'unknown', 'cancel', null, 'hide']);
  first.textContent = 'stale';
  middle.dataset.i18n = 'cancel';
  first['data-i18n-title'] = 'show';
  check('zh-CN', ['show', 'cancel', 'cancel', 'show', 'hide']);
  check('zh-TW', ['show', 'cancel', 'cancel', 'show', 'hide']);
  assert.equal(queried.size, 1 + markers.length);
});

test('attribute-only controls keep independent live markers and leave unrelated attributes alone', (t) => {
  t.after(() => i18n.apply('en'));
  const writes = [];
  const control = fields => ({
    ...fields,
    getAttribute(name) { return this[name] ?? null; },
    setAttribute(name, value) { writes.push(name); this[name] = value; },
  });
  const input = control({ 'data-i18n-placeholder': 'show', 'data-i18n-aria-label': 'hide', title: 'custom' });
  const image = control({ 'data-i18n-alt': 'cancel', 'data-i18n-title': 'show' });
  const doc = {
    documentElement: { lang: 'en' },
    querySelectorAll(selector) {
      return [input, image].filter(node => Object.hasOwn(node, selector.slice(1, -1)));
    },
  };
  i18n.apply('en', doc);
  assert.deepEqual(writes.sort(), [...markers].sort());
  assert.equal(input.placeholder, messages.show[0]);
  assert.equal(image.alt, messages.cancel[0]);
  writes.length = 0;
  i18n.apply('en', doc);
  assert.deepEqual(writes, []);
  input['data-i18n-aria-label'] = 'cancel';
  delete image['data-i18n-title'];
  i18n.apply('en', doc);
  assert.deepEqual(writes.sort(), ['aria-label', 'title']);
  assert.equal(input['aria-label'], messages.cancel[0]);
  assert.equal(image.title, null);
  image['data-i18n-title'] = 'hide';
  for (const code of ['zh-CN', 'zh-TW', 'en']) {
    i18n.apply(code, doc);
    assert.equal(input.title, 'custom');
    assert.equal(input.placeholder, i18n.msg('show'));
    assert.equal(input['aria-label'], i18n.msg('cancel'));
    assert.equal(image.alt, i18n.msg('cancel'));
    assert.equal(image.title, i18n.msg('hide'));
  }
});

test('missing markers on a newly collected binding fall back without a cached row', (t) => {
  t.after(() => i18n.apply('en'));
  const node = {
    dataset: {},
    getAttribute() { return null; },
    setAttribute(name, value) { this[name] = value; },
  };
  const doc = {
    documentElement: {},
    querySelectorAll(selector) { return selector === '[data-i18n]' ? [node] : []; },
  };
  i18n.apply('zh-TW', doc);
  assert.equal(node.textContent, undefined);
  // A warm pass can still have no catalog row for this node.
  i18n.apply('zh-TW', doc);
  assert.equal(node.textContent, undefined);
  node.dataset.i18n = 'show';
  i18n.apply('zh-TW', doc);
  assert.equal(node.textContent, messages.show[2]);
  delete node.dataset.i18n;
  i18n.apply('zh-TW', doc);
  assert.equal(node.textContent, undefined);
});

function* argumentTokens(source, start) {
  const tokens = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[\w$]+|\?\?|\?\.|\|\||&&|./gy;
  tokens.lastIndex = start;
  for (const match of source.matchAll(tokens)) {
    const part = match[0];
    if (!part.trim() || part.startsWith('//') || part.startsWith('/*')) continue;
    yield match;
  }
}

// Nested calls, arrays and objects are already grouped, so only top-level
// commas start fields. Leave spreads, computed names and variables to runtime tests.
function literalFields(item) {
  if (item === 'null' || item === 'undefined') return new Set();
  if (!item?.object) return null;
  const fields = new Set();
  let field = true;
  for (const part of item.object) {
    if (field) {
      if (typeof part !== 'string' || part === '.') return null;
      fields.add(part.replace(/^['"]|['"]$/g, ''));
    }
    field = part === ',';
  }
  return fields;
}

// For && only the final operand can supply a nonempty key or object.
// A nullish literal to the left of || or ?? always falls through.
function addFallbacks(parts, results) {
  let start = 0;
  for (let i = 0; i <= parts.length; i++) {
    if (i < parts.length && !['||', '??', '&&'].includes(parts[i])) continue;
    if (parts[i] !== '&&' && i === start + 1) {
      const item = parts[start];
      const choices = Array.isArray(item) ? outcomes(item) : [item];
      for (const choice of choices) {
        if (i < parts.length && (choice === 'null' || choice === 'undefined')) continue;
        results.push(choice);
      }
    }
    start = i + 1;
  }
}

// An expression before '?' is a condition, including any fallbacks.
function outcomes(parts) {
  const results = [];
  let start = parts.lastIndexOf(',') + 1;
  for (let i = start; i <= parts.length; i++) {
    if (i < parts.length && parts[i] !== '?' && parts[i] !== ':') continue;
    if (parts[i] !== '?') addFallbacks(parts.slice(start, i), results);
    start = i + 1;
  }
  return results;
}

function argument(source, start) {
  const groups = [[]];
  for (const token of argumentTokens(source, start)) {
    const part = token[0];
    if (groups.length === 1 && (part === ',' || part === ')')) {
      const choices = groups[0].length ? outcomes(groups[0]) : ['undefined'];
      return { choices, end: part, offset: token.index + 1 };
    }
    if (part === '{' || part === '[' || part === '(') groups.push([]);
    else if (part === '}' || part === ']' || part === ')') {
      const group = groups.pop();
      groups.at(-1).push(part === ')' ? group : part === '}' ? { object: group } : null);
    } else groups.at(-1).push(part);
  }
  assert.fail('unterminated message argument');
}

function auditCalls(source, used = new Set()) {
  for (const match of source.matchAll(/\bmsg\s*\(/g)) {
    const { choices, end, offset } = argument(source, match.index + match[0].length);
    let args;
    for (const item of choices) {
      if (typeof item !== 'string' || !/^['"`]/.test(item) || /^`.*\$\{/s.test(item)) continue;
      const key = item.slice(1, -1);
      assert.ok(Object.hasOwn(messages, key), 'unknown message ' + key);
      const names = params(messages[key][0]);
      if (end === ')') assert.deepEqual(names, [], key + ' missing arguments');
      else if (names.length) {
        args ??= argument(source, offset).choices;
        for (const choice of args) {
          // The selector deliberately reads the unfilled template with {}.
          if (key === 'selectionSize' && choice?.object?.length === 0) continue;
          const fields = literalFields(choice);
          if (fields) for (const name of names) assert.ok(fields.has(name), key + ' missing field ' + name);
        }
      }
      used.add(key);
    }
  }
}

test('direct message calls require known keys and arguments for parameterized labels', () => {
  for (const call of ["msg('invalid-key')", 'msg ("histCount")', 'msg(`switched`)', "msg('toString')"]) {
    assert.throws(() => auditCalls(call), assert.AssertionError);
  }
  auditCalls("msg('show'); msg('histCount', { count, total }); msg(selectedKey);");
});

test('conditional message keys check each literal outcome and its required fields', () => {
  for (const call of [
    "msg(ok ? 'show' : 'unknownKey')",
    "msg(ok ? 'histCount' : 'show')",
    "msg(first ? 'show' : second ? 'switched' : key, { count })",
    "msg(ready(a, b) ? key : 'histCount', { count })",
    "msg(ok ? 'switched' : 'histCount', { name, count })",
    "msg((ok ? 'show' : (ready ? 'cancel' : 'badKey')))",
    "msg(visible ? ('histCount') : ('hide'), { total })",
  ]) assert.throws(() => auditCalls(call), assert.AssertionError, call);
  const used = new Set();
  auditCalls('msg(enabled ? `dynamic${id}` : selected);', used);
  auditCalls(`msg(item?.id === 'status' ? 'show' : urgent ? "hide" : key);
    msg(active(a, { b: 'foo' }) ? 'switched' : 'histCount', { name, count, total });
    msg(ok ? another('notAKey') : /* action */ 'cancel');
    msg((chosen ? 'a' : 'b') === 'a' ? ('show') : mapping['fallback']);`, used);
  assert.deepEqual([...used].sort(), ['cancel', 'hide', 'histCount', 'show', 'switched']);
});

test('fallback keys require valid messages and all fields without counting conditions as keys', () => {
  for (const call of [
    "msg(key ?? 'unknownKey')",
    "msg(preferred || fallback || 'histCount', { count })",
    "msg(ok ? (selected ?? 'switched') : 'show', {})",
    "msg((ok ? 'badKey' : selected) || 'cancel')",
    "msg(ready && 'histCount' || 'hide')",
  ]) assert.throws(() => auditCalls(call), assert.AssertionError, call);
  const used = new Set();
  auditCalls(`msg(item?.label ?? 'show');
    msg((ready && 'hide') || (key ?? 'cancel'));
    msg(kind === 'state' || item?.id === 'status' ? key || 'show' : 'hide');
    msg((key ?? 'condition') ? 'show' : call('notAKey') || 'cancel');
    msg(key ?? 'histCount', { count, total });`, used);
  assert.deepEqual([...used].sort(), ['cancel', 'hide', 'histCount', 'show']);
});

test('literal arguments supply every named field, including after nested expressions', () => {
  for (const call of [
    "msg('histCount', { count })", "msg('histCount', { count, totla: total })",
    "msg('histCount', { count: get(a, total) })", "msg('histCount', { count: { total: n } })",
    "msg('histCount', { count: 'a, total' /*, total */ })", "msg('switched', {})",
    "msg('switched', )", "msg('switched', undefined)", "msg('switched', null)",
    "msg('selectionSize', { w, h, pw })", "msg('histCount', { count, // total\n })",
  ]) assert.throws(() => auditCalls(call), assert.AssertionError, call);
  auditCalls(`msg('histCount', { count: Math.max(0, get(a, b)), 'total': entries.length, });
    msg('histCount', { total, /* count */ count: foo({ x, y }) });
    msg('switched', { name: msg('show') });
    msg('wordPreview', report); msg('selectionSize', {});`);
});

test('each inline argument branch supplies the required fields, even next to dynamic values', () => {
  for (const call of [
    "msg('histCount', ok ? { count, total } : { count })",
    "msg('histCount', ready ? args : (other ? { total } : fallback))",
    "msg('histCount', ({ count: 1, details: { total } }))",
    "msg('histCount', (getArgs(), { total }))",
    "msg('switched', args ?? { label })",
    "msg('switched', (ready && { id }) || args)",
    "msg('switched', ok ? { name } : undefined)",
    "msg('selectionSize', ok ? {} : { w, h })",
    "msg(visible ? 'hide' : 'histCount', supplied || { total })",
  ]) assert.throws(() => auditCalls(call), /missing field/, call);
  auditCalls(`msg('histCount', ok ? { count, total } : ({ count: f(1, 2), total: x ? y : z }));
    msg('switched', getArgs({ id }) ?? { name: msg('show') });
    msg('switched', (ready ? args : null) ?? { name });
    msg((log('notAKey'), 'switched'), (log({}), { name }));
    msg('histCount', (check({}) || ready) ? args : { count, total, details: { flag } });
    msg('switched', fields || (enabled && { ...defaults }));
    msg('switched', map['unknown'] ?? { [field]: value });
    msg('selectionSize', full ? { w, h, pw, ph } : {});`);
});

test('all three pages mark visible copy and use English fallbacks and valid message keys', () => {
  const files = new Set();
  const used = new Set();
  for (const name of pages) {
    const html = read(name + '.html');
    assert.equal(attrs(html.match(/<html\b[^>]*>/)[0]).lang, 'en');
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
    if (name === 'index') assert.equal(scripts.shift(), 'lib/theme.js');
    assert.deepEqual(scripts.slice(0, 2), ['lib/messages.js', 'lib/i18n.js']);
    for (const file of scripts.slice(1)) files.add(file);
    auditPage(html, name, used);
  }
  // Give status callbacks, native error identifiers and other indirect
  // choices a name so deleting a row also fails.
  const table = require('../ui/lib/root-table.js');
  const indirect = [
    'familyNew',
    'clinicEmpty', 'clinicLength', 'clinicClear',
    ...Object.values(require('../ui/lib/grammar-diagnosis.js').types).flat()
      .filter(key => key.startsWith('clinic')),
    ...Object.values(require('../ui/lib/clinic-practice.js').pools).flat()
      .map(q => q.line).filter(key => key.startsWith('clinic')),
    ...new Set([...table.roots.flatMap(item => [item.meaning, item.hint]),
      ...Object.values(table.prefixes), ...Object.values(table.suffixes)].filter(key => key.startsWith('story'))),
    ...require('../ui/lib/grammar.js').topics,
    ...require('../ui/lib/grammar.js').bank.flatMap(q => [q.line, q.why]),
    ...new Set(require('../ui/lib/timed-passages.js').flatMap(passage => [
      passage.title, ...passage.parts, ...passage.terms.map(term => term.meaning),
      ...passage.questions.flatMap(q => [q.prompt, ...q.options]),
    ])),
    ...require('../ui/lib/minimal-pairs.js').flatMap(group =>
      group.pairs.flat().flatMap(term => [term.meaning, term.example])),
    ...require('../ui/lib/roleplay-scenes.js').flatMap(scene => [
      ...scene.endings,
      ...scene.turns.flatMap(turn => [turn.meaning, ...turn.prompts, ...turn.choices.map(choice => choice.line)]),
    ]),
    'wordAdded', 'fileImported', 'mergeDefault', 'mergeEmpty', 'mergeFailed', 'mergeInvalid', 'mergeMissing', 'mergeSaved',
    'permissionStillDenied', 'checkFailed', 'permOpened', 'resume', 'resumeLens', 'unpinTip',
    'shortcutReleaseFailed', 'hotkeyRestoreFailed', 'hotkeyUnavailable',
    'settingsInvalid', 'settingsConflict', 'settingsSaveFailed', 'settingsReadFailed',
    'settingsFontSize', 'settingsSource', 'hide', 'localHint', 'flatList',
    'dict', 'noSpeech', 'speechFailed', 'noSource', 'pinFailed',
    'reviewChanged', 'reviewSaveFailed', 'wrongChanged', 'stubbornChanged', 'wrongReview', 'dictationReview',
    'causeSpelling', 'causeMeaning', 'causeListening', 'causeContext',
    'reviewUndoFailed', 'reviewUndoStale', 'repeatChanged', 'dictationChanged', 'dictationHistorySaveFailed', 'dictationGradeSaveFailed',
    'planNewReached', 'planReviewReached', 'focusSaveFailed', 'trainingSaveFailed',
    'deckDuplicate', 'deckInvalidFilter', 'deckChanged', 'deckSaveFailed', 'deckCardChanged',
    'deckSessionChanged', 'deckReturnFailed',
    'sentenceBlank', 'sentenceChanged', 'sentenceSaveFailed',
    'partsLoadFailed', 'partsChanged',
    'raceLoadFailed', 'raceChanged', 'raceInterrupted', 'raceSaveFailed',
    'collocationLoadFailed', 'collocationChanged', 'collocationInterrupted', 'collocationSaveFailed',
    'listeningLoadFailed', 'listeningPlayFailed', 'listeningChanged', 'listeningInterrupted', 'listeningSaveFailed',
    'readerInvalid', 'readerTooLarge', 'readerRestoreFailed', 'readerLookupFailed',
    'articleEasy', 'articleModerate', 'articleHard', 'articleLoadFailed', 'articleReadFailed', 'articleSaveFailed',
    'articleMastery',
    'calibrationLoadFailed', 'calibrationChanged', 'calibrationSaveFailed',
    'plannerInvalid', 'plannerLoadFailed', 'plannerChanged', 'plannerUnconfirmed',
    'reminderInvalid', 'reminderLoadFailed', 'reminderClockError', 'reminderSaveFailed',
    'checkInLoadFailed', 'checkInSaveFailed', 'checkInChanged', 'checkInLimit', 'checkInUnconfirmed',
    'weakReviewTitle', 'overdueReviewTitle', 'overdueReturning', 'overdueReturnFailed',
    'clipboardEmpty', 'missingProfile', 'keepProfile', 'missingRecord', 'emptyWord', 'longWord', 'invalidBackup',
    'badRequest', 'authError', 'notFound', 'rateLimit', 'serviceError', 'canceled',
    'visionFailed', 'providerError', 'captureFailed', 'clipboardFailed',
    'masteredMatches', 'masteredMatchesAlpha', 'masteredMatchesEarliest', 'masteredRangeUpdated',
    'masteredSummary', 'masteredSummaryAlpha', 'masteredSummaryEarliest',
    'masteredMarkdownListDownloading', 'masteredMarkdownListDownloaded', 'masteredMarkdownListDownloadFailed',
    'masteredPlainTextCopying', 'masteredPlainTextCopied', 'masteredPlainTextCopyFailed',
    'masteredPlainTextDownloading', 'masteredPlainTextDownloaded', 'masteredPlainTextDownloadFailed',
    'masteredMarkdownTableCopying', 'masteredMarkdownTableCopied', 'masteredMarkdownTableCopyFailed',
    'masteredMarkdownTableDownloading', 'masteredMarkdownTableDownloaded', 'masteredMarkdownTableDownloadFailed',
    'masteredAnkiCopying', 'masteredAnkiCopied', 'masteredJsonCopying', 'masteredJsonCopied',
    'masteredJsonCompactCopying', 'masteredJsonCompactCopied', 'masteredJsonCompactCopyFailed',
    'masteredJsonCompactDownloading', 'masteredJsonCompactDownloaded', 'masteredJsonCompactDownloadFailed',
    'masteredJsonDownloading', 'masteredJsonDownloaded', 'masteredJsonDownloadFailed',
    'masteredCsvCopying', 'masteredCsvCopied', 'masteredCsvCopyFailed',
    'masteredCsvRowsCopying', 'masteredCsvRowsCopied', 'masteredCsvRowsCopyFailed',
    'masteredCsvRowsDownloading', 'masteredCsvRowsDownloaded', 'masteredCsvRowsDownloadFailed',
    'masteredCsvDownloading', 'masteredCsvDownloaded', 'masteredCsvDownloadFailed',
    'masteredTsvCopying', 'masteredTsvCopied', 'masteredTsvCopyFailed',
    'masteredTsvDownloading', 'masteredTsvDownloaded', 'masteredTsvDownloadFailed',
  ];
  const scripts = [...files].map(read).join('\n');
  auditCalls(scripts, used);
  // Word-specific keys are built from the spelling. Audit the actual cards
  // reachable from the loaded module, independently of the message catalog.
  assert.ok(files.has('lib/word-family.js'));
  for (const { nodes } of require('../ui/lib/word-family.js').buildFamilies([])) {
    for (const { card } of nodes.values()) {
      for (const key of [card.gloss, card.example]) {
        assert.ok(Object.hasOwn(messages, key), key);
        used.add(key);
      }
    }
  }
  for (const key of indirect) {
    assert.ok(!used.has(key), key + ' already has a direct reference');
    assert.match(scripts, new RegExp('\\b' + key + '\\b'), key);
    used.add(key);
  }
  assert.deepEqual([...used].sort(), Object.keys(messages).sort(), 'unknown or unaccounted message');
  const select = read('index.html').match(/<select name="ui_lang"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...select.matchAll(/value="([^"]+)"/g)].map(m => m[1]), i18n.locales);
  assert.doesNotMatch(select, /\bselected\b/);
});

test('the page audit rejects missing copy, invalid bindings and stale English', () => {
  for (const html of [
    '<p>忘记翻译</p>', '<p><kbd>Esc</kbd> Cancel</p>', '<input placeholder="缺少提示">',
    '<button aria-label="Save"></button>', '<button data-i18n-title="show"></button>',
    '<img alt="Save" data-i18n-alt="missing">', '<p data-i18n="show">Hide</p>',
    '<span data-i18n="encounter">Seen ×{count}</span>', '<span data-i18n-typo="show"></span>',
    '<button data-i18n="show">Show<kbd>Esc</kbd></button>',
    '<input placeholder=Missing>', '<button ARIA-LABEL="Missing"></button>',
    '<span data-i18n>…</span>', '<span data-i18n="hide" data-i18n="show">Show</span>',
    '<span>&#x4E2D;&#25991;</span>', '<div data-setting="unknownSetting"></div>',
    '<div data-setting="encounter"></div>', '<button aria-description="Copy now"></button>',
    '<input ARIA-VALUETEXT="Small">', '<div aria-roledescription="Slide"></div>',
    '<div aria-placeholder="Search"></div>', '<input type="SUBMIT" value="Save">',
    '<input type=reset value="清除">', '<INPUT TYPE=button VALUE="&#83;how">',
    '<optgroup label="Actions"></optgroup>', '<option label="Show"></option>',
    '<button aria-braillelabel="Copy"></button>', '<div aria-brailleroledescription="Slide"></div>',
    '<track label="English"/>', '<area alt="Close"/>',
    '<input type="&#98;utton" value="Click">',
  ]) assert.throws(() => auditPage(html, 'fixture'), assert.AssertionError);
  auditPage('<span data-i18n="show">&#83;how</span>', 'fixture');
  auditPage('<input title=Show data-i18n-title=show>', 'fixture');
  auditPage('<input type="hidden" value="internal"><option value="en" lang="en">English</option>', 'fixture');
  auditPage('<area alt="Show" data-i18n-alt="show"><track srclang="en">', 'fixture');
});

test('native error labels follow the interface and leave external details literal', (t) => {
  t.after(() => i18n.apply('en'));
  const detail = 'Example {error} $&';
  for (const [i, code] of i18n.locales.entries()) {
    i18n.apply(code);
    for (const [text, key] of [
      ['NSPasteboard 拒绝写入文本', 'copyFailed'], ['接口地址不是合法的 URL', 'invalidUrl'], ['明文 HTTP 会暴露', 'remoteHttp'],
      ['还没有设置 API Key', 'checkProfile'], ['无效的回响评分 9', 'invalidGrade'],
      ['无法打开系统设置（open 退出码 1）', 'openSettingsFailed'],
      ['OCR 仅支持 macOS', 'macOnly'], ['屏幕录制权限设置仅支持 macOS', 'macOnly'],
    ]) assert.equal(i18n.errorText(text), messages[key][i], key);
    for (const [prefix, key] of [
      ['Vision 识别失败: ', 'visionFailed'], ['接口错误: ', 'providerError'],
      ['截图失败：', 'captureFailed'], ['读取剪贴板失败：', 'clipboardFailed'],
    ]) assert.equal(i18n.errorText(prefix + detail), messages[key][i].replace('{error}', () => detail));
    for (const [text, key, status] of [
      ['接口返回 418：' + detail, 'serviceError', '418'],
      ['API Key 无效或权限不足（403）', 'authError', '403'],
      ['服务端错误（502），请稍后再试', 'serviceError', '502'],
    ]) {
      const label = messages[key][i].replace('{status}', status);
      assert.equal(i18n.errorText(text), code === 'zh-CN' ? text : label);
    }
    assert.equal(i18n.errorText('Upstream（400）'), 'Upstream（400）');
    assert.equal(i18n.errorText(detail), detail);
  }
});

test('fixed offline failures keep their own language and cannot leak an action into another error', (t) => {
  t.after(() => i18n.apply('en'));
  for (const column of [0, 2, 1, 0]) {
    i18n.apply(i18n.locales[column]);
    for (const [key, action] of [
      ['dictionaryMiss', 'edit'], ['dictionaryMissing', 'settings'], ['dictionaryInvalid', 'settings'],
      ['translationUnavailable'], ['translationIncomplete'], ['requestFailed'],
    ]) {
      const info = i18n.errorInfo(key);
      assert.equal(info.text, messages[key][column]);
      assert.equal(info.action, action);
      assert.equal(Reflect.set(info, 'action', 'capture'), false);
      assert.equal(i18n.errorInfo(key), info);
      const detail = key + ' {detail}';
      assert.deepEqual(i18n.errorInfo(detail), { text: detail });
    }
  }
});

test('only native HTTP headings select a recovery action in each language', (t) => {
  t.after(() => i18n.apply('en'));
  const detail = '接口返回 401：尚未获得「屏幕录制」权限 {status}';
  for (const [i, lang] of i18n.locales.entries()) {
    i18n.apply(lang);
    for (const [heading, status, key, action] of [
      ['请求被拒绝（400）', '400', 'badRequest', 'settings'],
      ['接口返回 401', '401', 'authError', 'settings'],
      ['接口返回 403 Forbidden', '403', 'authError', 'settings'],
      ['接口地址或模型不存在（404）', '404', 'notFound', 'settings'],
      ['服务端处理超时（408）', '408', 'timeout'],
      ['请求太频繁或额度不足（429）', '429', 'rateLimit'],
      ['服务端错误（503）', '503', 'serviceError'],
      ['接口返回 599', '599', 'serviceError'],
    ]) {
      const input = heading + '：' + detail;
      const label = messages[key][i].replace('{status}', status);
      const info = i18n.errorInfo(input);
      assert.equal(info.text, lang === 'zh-CN' ? input : label);
      assert.equal(info.action, action);
    }
    for (const input of ['接口返回 4010', '接口返回 401x', '服务端错误（4010）', '上游 ' + detail]) {
      assert.equal(i18n.errorInfo(input).action, undefined);
      assert.equal(i18n.errorText(input), input);
    }
    const external = i18n.errorInfo('接口错误: ' + detail);
    assert.equal(external.text, messages.providerError[i].replace('{error}', detail));
    assert.equal(external.action, undefined);
  }
});

test('provider details stay literal across retries and locale changes, even next to native headings', (t) => {
  t.after(() => i18n.apply('en'));
  for (const column of [0, 1, 2, 0]) {
    i18n.apply(i18n.locales[column]);
    for (const detail of [
      '', '接口返回 401：sample', '尚未获得「屏幕录制」权限', 'dictionaryMiss',
      '接口错误: {error} $& $1\n<sample>', '🙂'.repeat(2048),
    ]) {
      const input = '接口错误: ' + detail;
      const expected = messages.providerError[column].replace('{error}', () => detail);
      assert.deepEqual(i18n.errorInfo(input), { text: expected, action: undefined });
      assert.equal(i18n.errorText(input), expected);
    }
    for (const input of ['接口错误:', '接口错误： example', 'other 接口错误: sample']) {
      assert.equal(i18n.errorText(input), input);
    }
    assert.equal(i18n.errorInfo('接口返回 401').action, 'settings');
  }
});

test('native timeouts retain their original detail and shortcut precedence in each language', (t) => {
  t.after(() => i18n.apply('en'));
  for (const column of [0, 1, 2, 0]) {
    i18n.apply(i18n.locales[column]);
    for (const prefix of ['连接超时', '流式响应静默超时']) {
      for (const suffix of ['', '（120s 无新数据）', '：接口返回 401', '\n{status}']) {
        const input = prefix + suffix;
        assert.deepEqual(i18n.errorInfo(input), { text: column === 1 ? input : messages.timeout[column] });
      }
      const nested = prefix + ' 的快捷键 Ctrl+X 不是有效组合';
      const invalid = messages.invalidShortcut[column].replace('{shortcut}', 'Ctrl+X');
      assert.deepEqual(i18n.errorInfo(nested), { text: column === 1 ? nested : invalid });
      const external = '接口错误: ' + prefix;
      assert.equal(i18n.errorText(external), messages.providerError[column].replace('{error}', prefix));
      for (const input of [' ' + prefix, prefix.slice(0, -1), 'other ' + prefix]) {
        assert.deepEqual(i18n.errorInfo(input), { text: input });
      }
    }
  }
});

test('repeated HTTP failures reuse only catalog text across details and language changes', (t) => {
  t.after(() => i18n.apply('en'));
  const unused = { get status() { assert.fail('fixed label read status'); } };
  for (const i of [0, 2, 1, 0, 1, 2]) {
    i18n.apply(i18n.locales[i]);
    for (const [code, key] of [['404', 'notFound'], ['429', 'rateLimit']]) {
      assert.equal(i18n.msg(key, unused), messages[key][i]);
      for (const detail of ['first', 'second']) {
        const input = '接口返回 ' + code + '：' + detail;
        assert.equal(i18n.errorText(input), i === 1 ? input : messages[key][i]);
      }
    }
    for (const [code, key] of [
      ['503', 'serviceError'], ['502', 'serviceError'], ['401', 'authError'], ['403', 'authError'],
      ['408', 'timeout'], ['000', 'serviceError'],
    ]) {
      const input = '接口返回 ' + code + '：detail {status}';
      const info = i18n.errorInfo(input);
      assert.equal(info.text, i === 1 ? input : messages[key][i].replace('{status}', code));
      assert.equal(info.action, key === 'authError' ? 'settings' : undefined);
    }
  }
});

test('locale fallback, dynamic labels, validation and literal interpolation', (t) => {
  t.after(() => i18n.apply('en'));
  for (const code of [undefined, '', 'auto', 'zh-HK', 'toString', null, 3]) {
    i18n.apply(code);
    assert.equal(i18n.locale, 'en');
    assert.equal(H.ago(30, 40), 'Just now');
    assert.equal(H.formatIntervalDays(1), '1 day');
    assert.equal(H.formatIntervalDays(3), '3 days');
  }
  const name = 'x $& {name} <tag>';
  assert.equal(i18n.msg('switched', { name }), 'Switched to “' + name + '”');
  assert.equal(i18n.errorText('剪贴板里没有文字'), 'No text on the clipboard.');
  assert.match(i18n.errorText('请求太频繁或额度不足（429）'), /429/);
  for (const [i, lang] of i18n.locales.entries()) {
    i18n.apply(lang);
    assert.equal(H.ago(0, 20), messages.now[i]);
    assert.equal(H.ECHO_GRADES[2].label, messages.good[i]);
    assert.equal(H.echoModeLabel('recall'), messages.recall[i]);
    assert.equal(H.screenPermissionStatus(true).label, messages.granted[i]);
    assert.equal(H.validateSettings({ base_url: '' }), messages.missingUrl[i]);
    assert.equal(H.endpointUrlError('http://example.invalid', false), messages.remoteHttp[i]);
    assert.equal(H.endpointUrlError('http://example.invalid', true), null);
    assert.equal(i18n.errorText('没有识别到文字。'), messages.noText[i]);
  }
});

test('lens waits for the listener and drops buffered text on line or region changes', async () => {
  let ready;
  const listening = new Promise(resolve => { ready = resolve; });
  const starts = [];
  const lens = await start('lens', {}, {
    lens_ready: ({ session }) => starts.push(session),
  }, listening);
  assert.deepEqual(starts, []);
  ready();
  await flush();
  assert.deepEqual(starts, [42]);
  const send = (kind, id, text) => lens.emit('lens', { kind, id, text });
  send('source', 1, 'One');
  send('delta', 1, 'stale');
  send('source', 2, 'Two');
  send('delta', 1, 'late');
  send('delta', 2, 'new');
  send('done', 2);
  assert.equal(lens.id('tr').textContent, 'new');
  send('delta', 2, 'buffered');
  send('listening');
  send('done', 2);
  assert.equal(lens.id('tr').textContent, 'Translations appear here when subtitles are detected.');
});

test('lens startup failure follows the interface language', async () => {
  const lens = await start('lens', {}, { lens_ready: () => { throw new Error(); } });
  assert.match(lens.id('tr').textContent, /Couldn’t start/);
  lens.emit('ui-language', 'zh-CN');
  assert.match(lens.id('tr').textContent, /字幕镜启动失败/);
  lens.emit('ui-language', 'zh-TW');
  assert.match(lens.id('tr').textContent, /字幕鏡啟動失敗/);
});

test('subtitle errors discard queued text and cannot overwrite a newer line or region', async () => {
  const lens = await start('lens', {});
  const send = (kind, id, text) => lens.emit('lens', { kind, id, text, message: text });
  send('source', 1, 'First');
  send('delta', 1, 'partial');
  send('error', 1, 'translationUnavailable');
  send('delta', 1, 'late');
  lens.renderFrame();
  assert.equal(lens.id('src').textContent, 'First');
  assert.equal(lens.id('tr').textContent, '⚠︎ ' + messages.translationUnavailable[0]);
  lens.emit('ui-language', 'zh-TW');
  assert.equal(lens.id('tr').textContent, '⚠︎ ' + messages.translationUnavailable[2]);
  send('source', 2, 'Second');
  send('delta', 2, '完整');
  send('error', 1, 'translationIncomplete');
  send('done', 2);
  assert.equal(lens.id('tr').textContent, '完整');
  send('listening', 3);
  send('source', 2, 'Old region');
  send('error', 2, 'translationUnavailable');
  lens.renderFrame();
  assert.equal(lens.id('src').textContent, '');
  assert.equal(lens.id('tr').textContent, messages.waiting[2]);
});

test('local history can finish before the retranslate command resolves', async () => {
  let resolve;
  const main = await start('index', config(), {
    retranslate: () => new Promise(done => { resolve = done; }),
  });
  const emit = (payload) => main.emit('glance', payload);
  emit({ kind: 'source', id: 1, text: 'Original', mode: 'translate' });
  main.id('btn-retranslate').onclick();
  emit({ kind: 'retranslating', id: 2 });
  emit({ kind: 'delta', id: 2, text: '保存的译文' });
  emit({ kind: 'done', id: 2, cached: true, fromHistory: true });
  assert.equal(main.id('status').textContent, messages.fromHistory[0]);
  assert.equal(main.id('translation').textContent, '保存的译文');
  assert.equal(main.id('btn-copy').disabled, false);
  await main.emit('open-settings');
  main.id('ui-lang').value = 'zh-CN';
  await main.save();
  assert.equal(main.id('status').textContent, messages.fromHistory[1]);
  emit({ kind: 'source', id: 3, text: 'Next', mode: 'translate' });
  resolve(2);
  await flush();
  emit({ kind: 'error', id: 2, message: 'translationUnavailable' });
  emit({ kind: 'delta', id: 3, text: 'New' });
  emit({ kind: 'done', id: 3, cached: false, ms: 12 });
  assert.equal(main.id('translation').textContent, 'New');
});

test('history export forwards the displayed IDs and revision and shows the actual saved path', async () => {
  let args;
  const path = '/tmp/Glance-history-20261228-120000-2.csv';
  const main = await start('index', config(), {
    lexicon_list: () => [],
    history_list: () => ({ revision: 2, entries: [
      { id: '9', source: 'a', result: 'b', app: 'Safari', mode: 'dict', ts: 1 },
      { id: '8', source: 'c', result: 'd', app: 'Books', mode: 'dict', ts: 2 },
    ] }),
    history_export: input => { args = input; return path; },
  });
  await main.emit('open-lexicon');
  await main.id('tab-history').click();
  main.id('lex-search').value = 'Safari';
  main.id('lex-search').oninput();
  await main.id('hist-export').onclick();
  assert.deepEqual(structuredClone(args), { selection: { revision: 2, ids: ['9'] } });
  assert.equal(main.id('lex-stats').textContent, messages.exported[0].replace('{path}', path));
});

test('history export errors use the current interface language', async () => {
  for (const [i, ui_lang] of i18n.locales.entries()) {
    let error;
    const main = await start('index', { ...config(), ui_lang }, {
      lexicon_list: () => [],
      history_list: () => ({ revision: 0, entries: [] }),
      history_export: () => Promise.reject(error),
    });
    await main.emit('open-lexicon');
    await main.id('tab-history').click();
    for (const [reason, key] of [
      ['missingHome', 'missingHome'],
      ['找不到用户目录', 'missingHome'],
      ['historyExportFailed', 'historyExportFailed'],
    ]) {
      error = reason;
      await main.id('hist-export').onclick();
      assert.equal(main.id('lex-stats').textContent, messages[key][i], ui_lang);
    }
  }
});

test('an offline miss keeps the source and discards rendered and queued partial results', async () => {
  for (const [i, ui_lang] of i18n.locales.entries()) {
    const main = await start('index', { ...config(), ui_lang });
    const emit = (kind, text) => main.emit('glance', { kind, id: 7, text, message: text, mode: 'translate' });
    emit('source', 'Still here');
    emit('delta', 'first');
    main.renderFrame();
    assert.equal(main.id('translation').textContent, 'first');
    emit('delta', 'second');
    emit('error', 'translationUnavailable');
    emit('delta', 'late');
    emit('done');
    main.renderFrame();
    assert.equal(main.id('source').value, 'Still here');
    assert.equal(main.id('translation').textContent, '');
    assert.equal(main.id('error').textContent, messages.translationUnavailable[i]);
    assert.equal(main.id('btn-copy').disabled, true);
    assert.equal(main.id('skeleton').hidden, true);
    emit('error', 'translationIncomplete');
    assert.equal(main.id('error').textContent, messages.translationIncomplete[i]);
  }
});

function config() {
  const profile = { id: 'default', name: 'Default profile', model: 'example',
    base_url: 'http://localhost:1234', temperature: 0.2 };
  return {
    ...profile, profiles: [profile], active_profile_id: profile.id, translation_style: 'balanced',
    target_lang: 'ja', ocr_languages: ['en-US', 'de-DE'], lens_interval_ms: 800,
    hotkey_capture: 'CommandOrControl+Shift+1', history_limit: 200,
  };
}

test('live language round trips update every page binding including state-dependent labels', async () => {
  for (const page of pages) {
    const view = await start(page, { ...config(), hotkey_lens: '' });
    for (const i of [1, 2, 0]) {
      const code = i18n.locales[i];
      if (page === 'index') {
        await view.id('btn-settings').click();
        view.id('ui-lang').value = code;
        await view.save();
      } else {
        view.emit('ui-language', code);
      }
      assert.equal(view.locale(), code);
      // The fixture has two reviews, a local service, no Lens shortcut and a reselect overlay.
      const overrides = {
        'lex-review.textContent': messages.echo[i] + ' 2',
        'key-hint.textContent': messages.localHint[i],
        'btn-lens.title': messages.lens[i],
      };
      for (const attr of ['textContent', ...markers]) {
        const marker = attr === 'textContent' ? 'data-i18n' : 'data-i18n-' + attr;
        for (const node of view.document.querySelectorAll('[' + marker + ']')) {
          const key = attr === 'textContent' ? node.dataset.i18n : node.getAttribute(marker);
          const expected = overrides[node.id + '.' + attr] ?? messages[key][i];
          assert.equal(node[attr], expected, [page, code, key, attr].join(' '));
        }
      }
    }
  }
});

test('a first launch and a legacy config use English, Save persists, Cancel and errors do not', async () => {
  const state = config();
  let main = await start('index', state);
  assert.equal(main.locale(), 'en');
  await main.emit('open-settings');
  assert.equal(main.id('ui-lang').value, 'en');
  main.id('ui-lang').value = 'zh-TW';
  main.id('btn-cancel').onclick();
  assert.equal(main.locale(), 'en');
  assert.equal(state.ui_lang, undefined);
  await main.emit('open-settings');
  assert.equal(main.id('ui-lang').value, 'en');
  for (const [locale, settings, hint] of [
    ['zh-CN', '设置', '搜索'], ['zh-TW', '設定', '搜尋'], ['en', 'Settings', 'Search'],
  ]) {
    main.id('ui-lang').value = locale;
    await main.save();
    assert.equal(state.ui_lang, locale);
    assert.equal(main.locale(), locale);
    assert.equal(main.id('btn-settings')['aria-label'], settings);
    assert.equal(main.id('lex-search').placeholder, hint);
    assert.equal(state.target_lang, 'ja');
    assert.deepEqual(state.ocr_languages, ['en-US', 'de-DE']);
    main = await start('index', state);
    assert.equal(main.locale(), locale);
    await main.emit('open-settings');
    assert.equal(main.id('ui-lang').value, locale);
    assert.equal(main.id('btn-settings').title, settings + ' ⌘,');
  }
  const failed = await start('index', state, { save_config: () => { throw Error('write failed'); } });
  await failed.emit('open-settings');
  failed.id('ui-lang').value = 'zh-CN';
  await failed.save();
  assert.equal(failed.locale(), 'en');
  assert.equal(state.ui_lang, 'en');
  assert.match(failed.id('settings-msg').textContent, /write failed/);
});

test('a language change preserves the visibility action in Settings', async () => {
  const main = await start('index', config());
  await main.emit('open-settings');
  const toggle = main.id('toggle-key');
  toggle.click();
  assert.equal(toggle.textContent, messages.hide[0]);
  for (const code of ['zh-CN', 'zh-TW', 'en']) {
    main.id('ui-lang').value = code;
    await main.save();
    assert.equal(toggle.textContent, messages.hide[i18n.locales.indexOf(code)]);
  }
  toggle.click();
  assert.equal(toggle.textContent, messages.show[0]);
});

function watchWrites(node, property) {
  const writes = [];
  const access = Object.getOwnPropertyDescriptor(node, property);
  let current = node[property];
  Object.defineProperty(node, property, {
    configurable: true, get() { return access.get ? access.get.call(this) : current; },
    set(value) {
      writes.push(value);
      if (access.set) access.set.call(this, value);
      else current = value;
    },
  });
  return writes;
}

test('language changes write only the current edit, pin and report actions', async () => {
  const main = await start('index', config());
  const edit = main.id('btn-edit'), pin = main.id('btn-pin'), theme = main.id('report-theme');
  const editing = watchWrites(edit, 'textContent'), pinning = watchWrites(pin, 'title');
  const themes = watchWrites(theme, 'textContent');
  for (const active of [true, false]) {
    edit.onclick();
    await pin.onclick();
    theme.onclick();
    for (const i of [1, 2, 0]) {
      await main.emit('open-settings');
      editing.length = pinning.length = themes.length = 0;
      main.id('ui-lang').value = i18n.locales[i];
      await main.save();
      assert.equal(main.locale(), i18n.locales[i]);
      assert.deepEqual(editing, [messages[active ? 'done' : 'edit'][i]]);
      assert.deepEqual(pinning, [messages[active ? 'unpinTip' : 'pinTip'][i]]);
      assert.deepEqual(themes, [messages[active ? 'dark' : 'light'][i]]);
      assert.equal(pin['aria-pressed'], String(active));
    }
  }
});

test('a selector reselect title never flashes the initial action during language changes', async () => {
  let resolve;
  const selector = await start('selector', {}, {
    lens_selector_meta: () => new Promise(done => { resolve = done; }),
  });
  const title = selector.id('hint-title'), writes = watchWrites(title, 'textContent');
  const sub = selector.id('hint-sub');
  await selector.emit('ui-language', 'zh-TW');
  assert.deepEqual(writes.splice(0), [messages.selectArea[2]]);
  resolve({ reselect: true, monitor_count: 2 });
  await flush();
  assert.deepEqual(writes.splice(0), [messages.selectAgain[2]]);
  for (const i of [0, 1, 2]) {
    await selector.emit('ui-language', i18n.locales[i]);
    assert.deepEqual(writes.splice(0), [messages.selectAgain[i]]);
    assert.ok(sub.textContent.includes(messages.switchMonitor[i]));
    const first = sub.firstElementChild;
    assert.equal(first.textContent, 'Tab');
    await selector.emit('ui-language', i18n.locales[i]);
    assert.deepEqual(writes, []);
    assert.equal(sub.firstElementChild, first);
  }
});

test('the source toggle and window titles follow live language changes', async () => {
  const lens = await start('lens', { ui_lang: 'en' });
  const selector = await start('selector', { ui_lang: 'en' });
  for (const [i, code] of i18n.locales.entries()) {
    for (const [view, key] of [[lens, 'lens'], [selector, 'selectArea']]) {
      await view.emit('ui-language', code);
      const title = view.document.querySelectorAll('[data-i18n]').find(n => n.tagName === 'TITLE');
      assert.equal(title.textContent, messages[key][i]);
    }
    assert.equal(lens.id('b-src').textContent, messages.lensSource[i]);
    assert.equal(lens.id('b-src')['aria-label'], messages.toggleSourceLabel[i]);
  }
});

test('an active Lens error is translated again without interpolating the service detail', async () => {
  const lens = await start('lens', { ui_lang: 'en' });
  const detail = 'Example {error} $&';
  lens.emit('lens', { kind: 'source', id: 8, text: 'Example' });
  lens.emit('lens', { kind: 'error', id: 8, message: '接口错误: ' + detail });
  for (const [i, code] of i18n.locales.entries()) {
    await lens.emit('ui-language', code);
    assert.equal(lens.id('tr').textContent, '⚠︎ ' + messages.providerError[i].replace('{error}', () => detail));
  }
});

test('a new subtitle drops obsolete notices before the first delta but keeps a real translation', async () => {
  const lens = await start('lens', {});
  const tr = lens.id('tr');
  let id = 0;
  const send = (kind, value) => lens.emit('lens', { kind, id, text: value, message: value });
  for (const [kind, text, key] of [
    ['listening', '', 'waiting'], ['hint', '还没看到字幕', 'noSubtitles'],
    ['error', 'translationUnavailable', 'translationUnavailable'],
  ]) {
    send(kind, text);
    lens.emit('ui-language', 'zh-TW');
    assert.ok(tr.textContent.includes(messages[key][2]));
    id++;
    send('source', 'New source');
    assert.equal(tr.textContent, '', kind);
    lens.emit('ui-language', 'en');
    assert.equal(tr.textContent, '');
    assert.equal(tr.classList.contains('hint'), false);
    send('delta', 'Literal {app} $&');
    send('done');
    id++;
    send('source', 'Next source');
    lens.emit('ui-language', 'zh-CN');
    assert.equal(tr.textContent, 'Literal {app} $&');
    assert.ok(tr.classList.contains('stale'));
    send('delta', 'Next');
    send('done');
    assert.equal(tr.textContent, 'Next');
  }
});

test('Lens never announces the idle label while paused or listening to an app', async () => {
  const lens = await start('lens', {});
  const live = lens.id('live-text'), button = lens.id('b-pause');
  const app = 'Reader $& {app}';
  lens.emit('lens', { kind: 'listening', app });
  const writes = watchWrites(live, 'textContent');
  for (const [step, paused] of [false, true, false].entries()) {
    if (step) button.onclick();
    assert.equal(button.getAttribute('data-i18n-title'), paused ? 'resume' : 'pause');
    assert.equal(button.getAttribute('data-i18n-aria-label'), paused ? 'resumeLens' : 'pauseLens');
    for (const i of [1, 2, 0]) {
      writes.length = 0;
      lens.emit('ui-language', i18n.locales[i]);
      const label = paused ? messages.paused[i] : messages.listeningApp[i].replace('{app}', () => app);
      assert.deepEqual(writes, [label]);
      assert.equal(button.title, messages[paused ? 'resume' : 'pause'][i]);
      assert.equal(button['aria-label'], messages[paused ? 'resumeLens' : 'pauseLens'][i]);
      writes.length = 0;
      lens.emit('ui-language', i18n.locales[i]);
      assert.deepEqual(writes, []);
    }
  }
});

test('live subtitle changes preserve the translated line and paused controls', async () => {
  const lens = await start('lens', { ui_lang: 'zh-TW' });
  assert.equal(lens.locale(), 'zh-TW');
  lens.emit('lens', { kind: 'listening', app: 'Example' });
  assert.equal(lens.id('live-text').textContent, '正在聽 Example');
  lens.emit('lens', { kind: 'source', id: 1, text: 'Example' });
  lens.emit('lens', { kind: 'delta', id: 1, text: 'Original line' });
  lens.emit('lens', { kind: 'done', id: 1 });
  lens.id('b-pause').onclick();
  lens.emit('ui-language', 'en');
  assert.equal(lens.id('tr').textContent, 'Original line');
  assert.equal(lens.id('live-text').textContent, 'Paused');
  assert.equal(lens.id('b-pause')['aria-label'], 'Resume Subtitle Lens');
});

test('a new language event wins over a stale selector startup response', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const selector = await start('selector', {}, { get_ui_lang: () => pending });
  selector.emit('ui-language', 'zh-TW');
  resolve('en');
  await flush();
  assert.equal(selector.locale(), 'zh-TW');
  assert.equal(selector.id('hint-title').textContent, '重新框選字幕區域');
  assert.match(selector.id('hint-sub').textContent, /Tab 切換螢幕 · Esc 取消/);
  selector.emit('ui-language', 'zh-CN');
  assert.equal(selector.id('hint-title').textContent, '重新框选字幕区域');
});

async function copyFixture() {
  const pending = [], timers = [];
  const main = await start('index', config(), {
    copy: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  });
  const button = main.id('btn-copy');
  // The test DOM parses static elements into a flat list. Attach the actual translated span.
  const label = main.document.querySelectorAll('[data-i18n]').find(n => n.dataset.i18n === 'copyTranslation');
  button.append(label);
  main.window.setTimeout = (run, ms) => { if (ms === 1200) timers.push(run); return timers.length; };
  function result(id) {
    main.emit('glance', { kind: 'source', id, text: 'Sample', app: 'Reader', mode: 'translate' });
    main.emit('glance', { kind: 'delta', id, text: 'Sample ' + id });
    main.emit('glance', { kind: 'done', id });
  }
  result(1);
  return { main, button, label, pending, timers, result };
}

test('copy feedback follows live language changes until the latest notice expires', async () => {
  const { main, button, label, pending, timers } = await copyFixture();
  for (const [i, key] of [[1, 'copied'], [2, 'copyFailed'], [0, 'copied']]) {
    button.click();
    const reply = pending.shift();
    if (key === 'copied') reply.resolve();
    else reply.reject();
    await flush();
    assert.equal(label.textContent, messages[key][i18n.locales.indexOf(main.locale())]);
    await main.emit('open-settings');
    main.id('ui-lang').value = i18n.locales[i];
    await main.save();
    if (timers.length > 1) timers.shift()();
    assert.equal(label.textContent, messages[key][i]);
    assert.equal(button.classList.contains('done'), key === 'copied');
  }
  timers.shift()();
  assert.equal(label.textContent, messages.copyTranslation[0]);
  assert.equal(button.classList.contains('done'), false);
});

test('late copy replies cannot replace newer feedback or relabel the next result', async () => {
  const { button, label, pending, timers, result } = await copyFixture();
  button.click();
  button.click();
  pending[1].reject();
  await flush();
  pending[0].resolve();
  await flush();
  assert.equal(label.textContent, messages.copyFailed[0]);
  button.click();
  result(2);
  pending[2].resolve();
  await flush();
  assert.equal(label.textContent, messages.copyTranslation[0]);
  assert.equal(button.classList.contains('done'), false);
  assert.equal(timers.length, 1);
  button.click();
  pending[3].resolve();
  await flush();
  assert.equal(label.textContent, messages.copied[0]);
  result(3);
  assert.equal(label.textContent, messages.copyTranslation[0]);
  assert.equal(button.classList.contains('done'), false);
});

test('switching languages relabels active results and permission errors without editing content', async () => {
  const state = config();
  const main = await start('index', state);
  main.emit('glance', { kind: 'source', id: 1, text: 'An example', app: 'Reader', mode: 'dict', ocrMs: 25 });
  main.emit('glance', { kind: 'delta', id: 1, text: '保持原文 {count}' });
  main.emit('glance', { kind: 'done', id: 1, cached: true });
  assert.equal(main.id('status').textContent, 'OCR 25 ms · Cache hit');
  await main.emit('open-settings');
  main.id('ui-lang').value = 'zh-TW';
  await main.save();
  assert.equal(main.id('status').textContent, '辨識 25 ms · 快取命中');
  assert.equal(main.id('chip').textContent, '詞典');
  assert.equal(main.id('translation').textContent, '保持原文 {count}');
  assert.equal(main.id('source').value, 'An example');
  main.emit('glance', { kind: 'error', id: 2, message: '尚未获得「屏幕录制」权限' });
  assert.equal(main.id('error').textContent, messages.permissionHelp[2]);
  assert.equal(main.id('error-perm-actions').hidden, false);
  await main.emit('open-settings');
  main.id('ui-lang').value = 'en';
  await main.save();
  assert.equal(main.id('error').textContent, messages.permissionHelp[0]);
  assert.equal(main.id('error-perm-actions').hidden, false);
});

test('validation protects unsaved language, and explicit OCR changes remain available', async () => {
  const state = config();
  state.ui_lang = 'zh-CN';
  const main = await start('index', state);
  await main.emit('open-settings');
  main.id('ui-lang').value = 'en';
  main.form.elements.base_url.value = 'http://example.invalid';
  main.form.elements.allow_insecure_http.checked = false;
  await main.save();
  assert.equal(main.id('settings-msg').textContent, messages.remoteHttp[1]);
  assert.equal(state.ui_lang, 'zh-CN');
  assert.equal(main.locale(), 'zh-CN');
  main.form.elements.allow_insecure_http.checked = true;
  main.form.elements.ocr_languages.value = 'fr-FR';
  main.form.elements.target_lang.value = 'auto';
  await main.save();
  assert.equal(state.ui_lang, 'en');
  assert.deepEqual(state.ocr_languages, ['fr-FR']);
  assert.equal(state.target_lang, 'auto');
});

test('offline dictionary loads, reloads and reports a local hit in each locale', async () => {
  for (const [i, lang] of i18n.locales.entries()) {
    const calls = [];
    let folder = 0;
    const cfg = { ...config(), ui_lang: lang, offline_dictionary_only: false };
    const main = await start('index', cfg, {
      dictionary_status: ({ reload }) => {
        calls.push(reload);
        return reload ? { kind: 'ready', count: 420 } : { kind: 'missing' };
      },
      open_dictionary_dir: () => { folder++; },
    });
    assert.deepEqual(calls, []);
    await main.emit('open-settings');
    await flush();
    const status = main.id('dictionary-status');
    assert.equal(status.textContent, messages.dictionaryMissing[i]);
    await main.id('btn-dictionary-folder').onclick();
    assert.equal(folder, 1);
    await main.id('btn-dictionary-reload').onclick();
    assert.deepEqual(calls, [false, true]);
    assert.equal(status.textContent, messages.dictionaryReady[i].replace('{count}', '420'));
    const only = main.form.elements.offline_dictionary_only;
    assert.equal(only.checked, false);
    only.checked = true;
    await main.save();
    only.checked = false;
    await main.emit('open-settings');
    assert.equal(only.checked, true);
    const emit = payload => main.emit('glance', payload);
    emit({ kind: 'source', id: 2, text: 'sky', mode: 'dict' });
    emit({ kind: 'delta', id: 2, text: 'sky\n<plain text>' });
    emit({ kind: 'done', id: 2, fromDictionary: true, cached: false, ms: 0 });
    assert.equal(main.id('status').textContent, messages.offlineDictionary[i]);
    assert.equal(main.id('status').title, 'dictionary.tsv');
    assert.equal(main.id('translation').textContent, 'sky\n<plain text>');
    assert.equal(main.id('btn-copy').disabled, false);
    for (const message of ['dictionaryMiss', 'dictionaryMissing', 'dictionaryInvalid']) {
      emit({ kind: 'source', id: 3, text: 'unlisted', mode: 'dict' });
      emit({ kind: 'error', id: 3, message });
      assert.equal(main.id('error').textContent, messages[message][i]);
      assert.notEqual(main.id('status').title, 'dictionary.tsv');
      assert.equal(main.id('source').value, 'unlisted');
      assert.equal(main.id('btn-copy').disabled, true);
    }
  }
});

test('relabel a dictionary hit without substituting the active service or changing its text', async () => {
  const main = await start('index', config());
  main.emit('glance', { kind: 'source', id: 1, text: 'sky', mode: 'dict', ocrMs: 17 });
  main.emit('glance', { kind: 'delta', id: 1, text: 'sky\n天空' });
  main.emit('glance', { kind: 'done', id: 1, fromDictionary: true });
  assert.equal(main.id('status').textContent, 'OCR 17 ms · Offline dictionary');
  await main.emit('open-settings');
  main.id('ui-lang').value = 'zh-TW';
  await main.save();
  assert.equal(main.id('status').textContent, '辨識 17 ms · 離線詞典');
  assert.equal(main.id('status').title, 'dictionary.tsv');
  assert.equal(main.id('translation').textContent, 'sky\n天空');
});

test('pack status stays current across delayed replies, language changes and load failures', async () => {
  let pending;
  const responses = [
    () => new Promise(resolve => { pending = resolve; }),
    () => ({ kind: 'invalid', line: 22 }),
    () => ({ kind: 'empty' }),
    () => ({ kind: 'tooLarge' }),
    () => { throw new Error('untranslated detail'); },
  ];
  const main = await start('index', config(), {
    dictionary_status: () => responses.shift()(),
    open_dictionary_dir: () => { throw new Error('untranslated detail'); },
  });
  await main.emit('open-settings');
  const status = main.id('dictionary-status');
  const button = main.id('btn-dictionary-reload');
  assert.equal(button.disabled, true);
  await main.emit('open-settings');
  await flush();
  pending({ kind: 'ready', count: 1 });
  await flush();
  assert.equal(status.textContent, messages.dictionaryLine[0].replace('{line}', '22'));
  main.id('ui-lang').value = 'zh-TW';
  await main.save();
  assert.equal(status.textContent, messages.dictionaryLine[2].replace('{line}', '22'));
  for (const key of ['dictionaryEmpty', 'dictionaryTooLarge', 'dictionaryUnreadable']) {
    await button.onclick();
    assert.equal(status.textContent, messages[key][2]);
    assert.equal(button.disabled, false);
  }
  await main.id('btn-dictionary-folder').onclick();
  assert.equal(main.id('settings-msg').textContent, messages.dictionaryFolderError[2]);
});

test('all OCR estimates follow the interface language without changing the saved auto setting', async () => {
  const state = { ...config(), ocr_languages: ['auto'] };
  const main = await start('index', state);
  const names = {
    'en-US': 'english', 'zh-Hans': 'zhCN', 'zh-Hant': 'zhTW', 'ja-JP': 'japanese',
    'ko-KR': 'korean', 'fr-FR': 'french', 'de-DE': 'german', 'es-ES': 'spanish',
  };
  let id = 0;
  for (const [i, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    if (i) {
      await main.emit('open-settings');
      main.id('ui-lang').value = lang;
      await main.save();
      assert.deepEqual(state.ocr_languages, ['auto']);
      assert.equal(main.id('src-language').textContent, messages.detectedLanguage[i].replace('{language}', messages.spanish[i]));
    }
    for (const [detectedLanguage, key] of Object.entries(names)) {
      main.emit('glance', { kind: 'source', id: ++id, text: 'sample', mode: 'translate', ocrMs: 3, detectedLanguage });
      assert.equal(main.id('src-language').textContent, messages.detectedLanguage[i].replace('{language}', messages[key][i]));
    }
  }
});
