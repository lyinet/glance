const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush, read } = require('./ui-harness.js');
const selection = require('../ui/lib/selection.js');

const display = {
  revision: 4, monitor_count: 2, width: 1440, height: 900,
  scale: 2, min_width: 24, min_height: 12,
};
const point = (clientX, clientY) => ({ clientX, clientY });

async function selector(overrides = {}, scripts) {
  const sent = [];
  let canceled = 0;
  const ui = await start('selector', {}, {
    lens_selector_meta: () => display,
    lens_region_selected: r => { sent.push({ ...r }); return true; },
    lens_select_cancel: () => { canceled++; },
    ...overrides,
  }, undefined, scripts);
  const fire = (type, x, y, extra) => ui.window.dispatchEvent({
    type, button: 0, pointerId: 7, ...point(x, y), ...extra,
  });
  const key = key => fire('keydown', 0, 0, { key, preventDefault() {} });
  return { ...ui, fire, key, sent, canceled: () => canceled };
}

test('Retina drag in reverse direction shares one snapped rectangle with preview and IPC', async () => {
  const { fire, sent, id, emit, locale, renderFrame } = await selector();
  assert.equal(locale(), 'en');
  fire('pointerdown', 110.5, 51.25);
  fire('pointermove', 10.25, 20.75);
  renderFrame();
  const style = id('box').style;
  assert.deepEqual([style.left, style.top, style.width, style.height], ['10px', '20px', '101px', '32px']);
  assert.match(read('selector.html'), /#box\s*\{[^}]*box-sizing:\s*border-box/);
  assert.equal(id('size').textContent, '101 × 32 pt · 202 × 64 px');
  emit('ui-language', 'zh-CN');
  assert.equal(id('size').textContent, '101 × 32 点 · 202 × 64 像素');
  emit('ui-language', 'zh-TW');
  assert.equal(id('size').textContent, '101 × 32 點 · 202 × 64 像素');
  fire('pointerup', 10.25, 20.75);
  fire('pointerup', 10.25, 20.75);
  assert.deepEqual(sent, [{ revision: 4, x: 10, y: 20, w: 101, h: 32 }]);
});

test('the same point dimensions use the new screen scale after Tab, even mid-drag', async () => {
  const { fire, key, id, renderFrame, sent, emit } = await selector({
    lens_selector_next_monitor: () => ({ ...display, revision: 5, scale: 1.5 }),
  });
  fire('pointerdown', 100, 100);
  fire('pointermove', 125, 113);
  renderFrame();
  assert.equal(id('size').textContent, '25 × 13 pt · 50 × 26 px');
  fire('pointermove', 600, 400);
  key('Tab');
  await flush();
  renderFrame();
  await flush();
  fire('pointerdown', 100, 100);
  fire('pointermove', 75, 87);
  renderFrame();
  assert.equal(id('size').textContent, '25 × 13 pt · 38 × 20 px');
  fire('pointermove', 73, 85);
  emit('ui-language', 'zh-CN');
  assert.equal(id('size').textContent, '25 × 13 点 · 38 × 20 像素');
  renderFrame();
  assert.equal(id('size').textContent, '27 × 15 点 · 41 × 23 像素');
  fire('pointerup', 75, 87);
  assert.deepEqual(sent, [{ revision: 5, x: 75, y: 87, w: 25, h: 13 }]);
});

test('each language can resize for a full batch without formatting another catalog message', async () => {
  const { fire, window, id, emit, renderFrame } = await selector({}, {
    'lib/i18n.js': read('lib/i18n.js') + `
      const originalMsg = GlanceI18n.msg;
      window.sizeCalls = 0;
      GlanceI18n.msg = (key, values) => {
        if (key === 'selectionSize') window.sizeCalls++;
        return originalMsg(key, values);
      };
    `,
  });
  fire('pointerdown', 0, 0);
  const writes = trackSize(id('size'));
  for (const lang of ['en', 'zh-CN', 'zh-TW']) {
    emit('ui-language', lang);
    const calls = window.sizeCalls, before = writes();
    for (let i = 1; i <= 16; i++) {
      fire('pointermove', 30 + i, 24 + i);
      renderFrame();
    }
    assert.equal(writes() - before, 16);
    assert.equal(window.sizeCalls, calls);
  }
});

test('returning to a corner reuses the size label only for both dimensions and the current language', async () => {
  const { window, id, fire, renderFrame, emit, sent } = await selector({}, {
    'selector.js': `
      window.pixelRounds = 0;
      const roundPixels = Math.round;
      Math.round = n => { window.pixelRounds++; return roundPixels(n); };
      ${read('selector.js')}
      Math.round = roundPixels;
    `,
  });
  const move = (x, y, expected) => {
    fire('pointermove', x, y);
    renderFrame();
    assert.equal(id('size').textContent, expected);
  };
  fire('pointerdown', 100, 100);
  move(-1, -1, '100 × 100 pt · 200 × 200 px');
  move(152, 126, '52 × 26 pt · 104 × 52 px');
  const rounds = window.pixelRounds;
  assert.ok(rounds > 0);
  move(-2, -3, '100 × 100 pt · 200 × 200 px');
  // Same dimensions from the opposite direction, with a new endpoint.
  move(48, 74, '52 × 26 pt · 104 × 52 px');
  assert.equal(window.pixelRounds, rounds);
  move(0, 1, '100 × 99 pt · 200 × 198 px');
  move(153, 126, '53 × 26 pt · 106 × 52 px');
  emit('ui-language', 'zh-CN');
  assert.equal(id('size').textContent, '53 × 26 点 · 106 × 52 像素');
  move(0, 1, '100 × 99 点 · 200 × 198 像素');
  emit('ui-language', 'zh-TW');
  move(153, 126, '53 × 26 點 · 106 × 52 像素');
  fire('pointerup', 153, 126);
  assert.deepEqual(sent, [{ revision: 4, x: 100, y: 100, w: 53, h: 26 }]);
});

test('size labels preserve translated prefixes and reordered fields across language changes', async () => {
  const { window, fire, id, renderFrame, emit } = await selector();
  // Change only this window's synthetic catalog before either translation is read.
  const labels = window.GlanceMessages.selectionSize;
  labels[1] = '像素 {ph} × {pw}，点 {h} × {w}';
  labels[2] = '點 [{w}/{h}]，像素 [{pw}/{ph}]';
  fire('pointerdown', 0, 0);
  fire('pointermove', 97, 33);
  renderFrame();
  emit('ui-language', 'zh-CN');
  assert.equal(id('size').textContent, '像素 66 × 194，点 33 × 97');
  fire('pointermove', 101, 43);
  renderFrame();
  assert.equal(id('size').textContent, '像素 86 × 202，点 43 × 101');
  emit('ui-language', 'zh-TW');
  assert.equal(id('size').textContent, '點 [101/43]，像素 [202/86]');
  emit('ui-language', 'unknown');
  assert.equal(id('size').textContent, '101 × 43 pt · 202 × 86 px');
});

test('CSS viewport scaling and fractional backing scale are independent', async () => {
  const { fire, sent, window, id, renderFrame } = await selector({
    lens_selector_meta: () => ({ ...display, scale: 1.5, monitor_count: 1 }),
  });
  window.innerWidth = 960;
  window.innerHeight = 600;
  assert.doesNotMatch(id('hint-sub').textContent, /Tab/);
  window.devicePixelRatio = 2.25;
  fire('pointerdown', 800, 550);
  fire('pointermove', 1260, 725);
  renderFrame();
  assert.equal(id('size').textContent, '240 × 75 pt · 360 × 113 px');
  assert.equal(id('box').style.width, '160px');
  fire('pointerup', 1260, 725);
  assert.deepEqual(sent, [{ revision: 4, x: 1200, y: 825, w: 240, h: 75 }]);
});

test('reject tiny or off-screen drags before expanding to whole points, then allow retry', async () => {
  const { fire, sent, id } = await selector();
  for (const [x,y] of [[23.99,90], [80,11.99], [0,100], [Infinity,NaN]]) {
    fire('pointerdown', 0, 0);
    fire('pointerup', x, y);
    assert.equal(id('box').style.display, 'none');
  }
  fire('pointerdown', 1420, 860);
  fire('pointerup', 1900, 1500);
  assert.equal(sent.length, 0);
  fire('pointerdown', 24, 12);
  fire('pointerup', -30, -50);
  assert.deepEqual(sent, [{ revision: 4, x: 0, y: 0, w: 24, h: 12 }]);
});

test('Tab during drag invalidates old pointer and waits for destination viewport', async () => {
  const switched = [];
  const { fire, key, sent, renderFrame, window, id } = await selector({
    lens_selector_next_monitor: ({ revision }) => {
      switched.push(revision);
      return { ...display, revision: 5, width: 1920, height: 1080, scale: 1 };
    },
  });
  fire('pointerdown', 10, 15);
  fire('pointermove', 450, 80);
  key('Tab');
  key('Tab');
  fire('pointerup', 450, 80);
  await flush();
  fire('pointerdown', 10, 10);
  fire('pointerup', 400, 80);
  assert.deepEqual(switched, [4]);
  assert.equal(sent.length, 0);
  window.innerWidth = 1920;
  window.innerHeight = 1080;
  renderFrame();
  await flush();
  assert.equal(id('box').style.display, 'none');
  fire('pointerdown', 1400, 800);
  fire('pointermove', 1820, 840);
  renderFrame();
  assert.equal(id('size').textContent, '420 × 40 pt · 420 × 40 px');
  fire('pointerup', 1820, 840);
  assert.deepEqual(sent, [{ revision: 5, x: 1400, y: 800, w: 420, h: 40 }]);
});

function trackSize(node) {
  const { get, set } = Object.getOwnPropertyDescriptor(node, 'textContent');
  let writes = 0;
  Object.defineProperty(node, 'textContent', {
    get, set(text) { writes++; set.call(this, text); },
  });
  return () => writes;
}

test('a stationary or clipped pointer needs no more frames until either axis moves', async () => {
  const { frameRequests: frames, fire, id, window, renderFrame, sent } = await selector();
  window.innerWidth = 960;
  window.innerHeight = 600;
  fire('pointerdown', 500, 300);
  fire('pointermove', 500, 300);
  assert.equal(frames(), 0);
  fire('pointermove', 1000, -20);
  renderFrame();
  assert.equal(id('size').textContent, '690 × 450 pt · 1380 × 900 px');
  for (let i = 0; i < 16; i++) {
    fire('pointermove', 960 + i, -i);
    renderFrame();
  }
  assert.equal(frames(), 1);
  fire('pointermove', 960, 10);
  renderFrame();
  assert.equal(id('box').style.top, '10px');
  fire('pointermove', 900, 10);
  renderFrame();
  assert.equal(frames(), 3);
  assert.equal(id('box').style.width, '400px');
  fire('pointerup', 100, 400);
  assert.deepEqual(sent, [{ revision: 4, x: 150, y: 450, w: 600, h: 150 }]);
});

test('zoomed reverse jitter skips identical previews but release still checks each raw minimum', async () => {
  const { frameRequests: frames, fire, id, window, renderFrame, sent, emit } = await selector();
  window.innerWidth = 960;
  window.innerHeight = 600;
  const end = (type, w, h) => fire(type, 500 - w / 1.5, 300 - h / 1.5);
  for (const [w, h] of [[23.999, 12], [24, 11.999], [24, 12]]) {
    fire('pointerdown', 500, 300);
    const count = frames();
    end('pointermove', 24, 12);
    renderFrame();
    for (const delta of [0.2, 0.5, 0.999, 0]) {
      end('pointermove', 24 - delta, 12 - delta);
      renderFrame();
    }
    assert.equal(frames(), count + 1);
    emit('ui-language', 'zh-CN');
    assert.equal(id('size').textContent, '24 × 12 点 · 48 × 24 像素');
    end('pointerup', w, h);
    if (w < 24 || h < 12) assert.deepEqual(sent, []);
  }
  assert.deepEqual(sent, [{ revision: 4, x: 726, y: 438, w: 24, h: 12 }]);
});

test('sub-point reversals respect both edges, pending moves and invalid samples', async () => {
  const { frameRequests: frames, fire, id, window, renderFrame, sent } = await selector();
  fire('pointerdown', 100.5, 30.5);
  for (const x of [100.25, 100.75, 100, 101]) {
    fire('pointermove', x, 30.25);
    renderFrame();
  }
  assert.equal(frames(), 0);
  fire('pointermove', 99.99, 30.25);
  renderFrame();
  assert.equal(id('box').style.left, '99px');
  fire('pointermove', 101.01, 30.25);
  renderFrame();
  assert.equal(id('box').style.left, '100px');
  assert.equal(id('box').style.width, '2px');
  fire('pointermove', 150, 80);
  fire('pointermove', 101.75, 30.75);
  renderFrame();
  assert.equal(id('box').style.width, '2px');
  assert.equal(frames(), 3);
  fire('pointermove', 101.5, 31.01);
  renderFrame();
  assert.equal(id('box').style.height, '2px');
  fire('pointermove', 101.8, 31.2);
  assert.equal(frames(), 4);
  fire('pointermove', 101.8, NaN);
  fire('pointerup', 150, 80);
  assert.deepEqual(sent, []);
  assert.equal(id('box').style.display, 'none');
});

test('a move back to the painted corner overrides a pending move and never masks bad input', async () => {
  const { frameRequests: frames, fire, id, window, renderFrame, sent } = await selector();
  fire('pointerdown', 100, 100);
  fire('pointermove', -1, 999);
  renderFrame();
  fire('pointermove', 200, 200);
  fire('pointermove', -2, 901);
  renderFrame();
  assert.equal(id('size').textContent, '100 × 800 pt · 200 × 1600 px');
  fire('pointermove', 0, 900);
  assert.equal(frames(), 2);
  fire('pointermove', -Infinity, 902);
  fire('pointerup', 0, 900);
  assert.equal(id('box').style.display, 'none');
  assert.deepEqual(sent, []);
});

test('previews reuse the viewport but release checks both dimensions before resize arrives', async () => {
  const { fire, id, window, renderFrame, sent } = await selector();
  const reads = [0, 0];
  let height = 900;
  Object.defineProperties(window, {
    innerWidth: { get() { reads[0]++; return 1440; } },
    innerHeight: { get() { reads[1]++; return height; } },
  });
  fire('pointerdown', 100, 100);
  assert.deepEqual(reads, [1, 1]);
  for (let i = 0; i < 16; i++) {
    fire('pointermove', 200 + i, 150 + i);
    renderFrame();
  }
  assert.deepEqual(reads, [1, 1]);
  assert.equal(id('size').textContent, '115 × 65 pt · 230 × 130 px');
  fire('pointermove', 400, 200);
  height = 600;
  fire('pointerup', 400, 200);
  renderFrame();
  assert.deepEqual(reads, [2, 2]);
  assert.deepEqual(sent, []);
  assert.equal(id('box').style.display, 'none');

  fire('pointerdown', 100, 100);
  fire('pointermove', 400, 200);
  window.dispatchEvent({ type: 'resize' });
  renderFrame();
  fire('pointerup', 400, 200);
  assert.equal(id('box').style.display, 'none');
  assert.deepEqual(sent, []);
  fire('pointerdown', 100, 100);
  fire('pointerup', 400, 200);
  assert.deepEqual(sent, [{ revision: 4, x: 100, y: 150, w: 300, h: 150 }]);
});

test('each drag reads the live box and label styles once, including a retry on another display', async () => {
  const { fire, id, key, renderFrame, sent } = await selector({
    lens_selector_next_monitor: () => ({ ...display, revision: 5, scale: 1 }),
  });
  const reads = [0, 0];
  const [box, label] = ['box', 'size'].map((name, i) => {
    const node = id(name), style = node.style;
    Object.defineProperty(node, 'style', { get() { reads[i]++; return style; } });
    return style;
  });
  for (const scale of [2, 1]) {
    reads.fill(0);
    fire('pointerdown', 200, 60);
    for (const [x, y] of [[310, 90], [100, 10], [200, 60], [224, 72]]) {
      fire('pointermove', x, y);
      renderFrame();
      assert.equal(box.left, Math.min(200, x) + 'px');
      assert.equal(label.top, y < 24 ? '2px' : '-24px');
      assert.equal(label.left, x < 220 ? '0' : 'auto');
    }
    assert.deepEqual(reads, [1, 1]);
    assert.equal(id('size').textContent, '24 × 12 pt · ' + 24 * scale + ' × ' + 12 * scale + ' px');
    if (scale === 2) {
      key('Tab');
      await flush();
      renderFrame();
      await flush();
    }
  }
  fire('pointerup', 224, 72);
  assert.deepEqual(sent, [{ revision: 5, x: 200, y: 60, w: 24, h: 12 }]);
});

test('the overlay binds the frame scheduler once and isolates queued callbacks on retry', async () => {
  const { window, fire, id, pendingFrames, renderFrame, sent } = await selector({}, {
    'selector.js': `
      const enqueue = window.requestAnimationFrame;
      window.frameReads = 0;
      Object.defineProperty(window, 'requestAnimationFrame', {
        get() {
          window.frameReads++;
          return function (callback) {
            'use strict';
            if (this !== window) throw new Error('Missing Window receiver');
            return enqueue(callback);
          };
        },
      });
      ${read('selector.js')}
    `,
  });
  fire('pointerdown', 100, 100);
  for (let i = 0; i < 16; i++) {
    fire('pointermove', 140 + i, 140);
    fire('pointermove', 160 + i, 140);
    assert.equal(pendingFrames(), 1);
    renderFrame();
    assert.equal(id('size').textContent, `${60 + i} × 40 pt · ${120 + i * 2} × 80 px`);
  }
  assert.equal(window.frameReads, 1);
  fire('pointermove', 200, 140);
  fire('pointercancel');
  fire('pointerdown', 200, 200);
  fire('pointermove', 200, 140);
  fire('pointermove', 240, 140);
  assert.equal(window.frameReads, 1);
  assert.equal(pendingFrames(), 2);
  const writes = trackSize(id('size'));
  renderFrame();
  assert.equal(writes(), 1);
  assert.equal(id('size').textContent, '40 × 60 pt · 80 × 120 px');
  fire('pointerup', 240, 140);
  assert.deepEqual(sent, [{ revision: 4, x: 200, y: 140, w: 40, h: 60 }]);
});

test('one preview per frame uses the last matching pointer, release is synchronous', async () => {
  const { fire, sent, id, renderFrame } = await selector();
  const writes = trackSize(id('size'));
  fire('pointerdown', 60, 30);
  for (let x = 61; x <= 120; x++) fire('pointermove', x, 60);
  fire('pointermove', 900, 700, { pointerId: 8 });
  assert.equal(writes(), 1);
  renderFrame();
  assert.equal(writes(), 2);
  assert.equal(id('size').textContent, '60 × 30 pt · 120 × 60 px');
  fire('pointermove', 400, 200);
  fire('pointerup', 30.5, 13.25);
  assert.deepEqual(sent, [{ revision: 4, x: 30, y: 13, w: 30, h: 17 }]);
  renderFrame();
  assert.equal(writes(), 3);
  assert.equal(id('size').textContent, '30 × 17 pt · 60 × 34 px');
});

test('moves snapshot coordinates once, and a bad sample cancels the pending preview', async () => {
  const { fire, window, sent, id, renderFrame } = await selector();
  fire('pointerdown', 10, 10);
  const reads = [0, 0];
  window.dispatchEvent({
    type: 'pointermove', pointerId: 7,
    get clientX() { reads[0]++; return 110; },
    get clientY() { reads[1]++; return 60; },
  });
  renderFrame();
  assert.deepEqual(reads, [1, 1]);
  assert.equal(id('size').textContent, '100 × 50 pt · 200 × 100 px');
  fire('pointermove', 240, 140);
  fire('pointermove', NaN, 150);
  fire('pointermove', 270, 160);
  renderFrame();
  fire('pointerup', 270, 160);
  assert.equal(id('box').style.display, 'none');
  assert.deepEqual(sent, []);
});

test('unchanged snapped bounds skip writes but release still checks the raw minimum', async () => {
  const { fire, sent, id, renderFrame, emit } = await selector();
  const writes = trackSize(id('size'));
  let styles = 0;
  id('box').style = new Proxy(id('box').style, {
    set(target, key, value) { styles++; return Reflect.set(target, key, value); },
  });
  fire('pointerdown', 100, 30);
  fire('pointermove', 124, 42);
  renderFrame();
  const before = styles;
  for (const x of [123.2, 123.5, 123.9]) {
    fire('pointermove', x, 42);
    renderFrame();
  }
  assert.equal(styles, before);
  assert.equal(writes(), 2);
  emit('ui-language', 'zh-TW');
  assert.equal(id('size').textContent, '24 × 12 點 · 48 × 24 像素');
  fire('pointerup', 123.99, 42);
  assert.equal(id('box').style.display, 'none');
  assert.deepEqual(sent, []);
});

test('reversing with equal dimensions moves the box and label without rebuilding text', async () => {
  const { fire, id, renderFrame, emit } = await selector();
  const writes = trackSize(id('size'));
  fire('pointerdown', 200, 30);
  fire('pointermove', 300, 50);
  renderFrame();
  assert.equal(id('size').style.right, '0');
  assert.equal(id('size').style.top, '-24px');
  fire('pointermove', 100, 10);
  renderFrame();
  assert.equal(id('box').style.left, '100px');
  assert.equal(id('box').style.top, '10px');
  assert.equal(id('size').style.left, '0');
  assert.equal(id('size').style.top, '2px');
  assert.equal(writes(), 2);
  fire('pointermove', 60, 5);
  emit('ui-language', 'zh-CN');
  renderFrame();
  assert.equal(id('size').textContent, '140 × 25 点 · 280 × 50 像素');
});

test('canceled frames cannot paint over a new drag with a reused pointer ID', async () => {
  const { fire, id, sent, renderFrame, key, canceled } = await selector();
  for (const reason of ['blur', 'resize', 'pointercancel', 'lostpointercapture', 'pointermove']) {
    fire('pointerdown', 0, 0);
    fire('pointermove', 700, 500);
    fire(reason, NaN, Infinity);
    fire('pointerup', 700, 500);
    fire('pointerdown', 30, 20);
    renderFrame();
    assert.equal(id('box').style.left, '30px');
    assert.equal(id('box').style.width, '0px');
    fire('pointercancel');
  }
  fire('pointerdown', 0, 0);
  fire('pointermove', 100, 80);
  key('Escape');
  renderFrame();
  assert.equal(canceled(), 1);
  assert.equal(id('box').style.display, 'none');
  assert.deepEqual(sent, []);
});

test('blur, viewport resize, pointer loss, alternate buttons and Escape do not submit', async () => {
  const { fire, key, sent, canceled, window } = await selector();
  for (const event of ['blur', 'resize', 'pointercancel', 'lostpointercapture']) {
    fire('pointerdown', 0, 0);
    fire(event);
    fire('pointerup', 100, 30);
  }
  fire('pointerdown', 10, 10);
  window.innerWidth = 1200;
  fire('pointerup', 100, 30);
  fire('pointerdown', 10, 10, { button: 2 });
  fire('pointerup', 250, 60);
  fire('pointerdown', 0, 0);
  fire('pointerup', 100, 30, { pointerId: 8 });
  key('Escape');
  fire('pointerup', 100, 30);
  assert.equal(canceled(), 1);
  assert.equal(sent.length, 0);
});

test('rejected layout refreshes metadata before the next selection', async () => {
  const attempts = [];
  const { fire } = await selector({
    lens_selector_meta: () => ({ ...display, revision: attempts.length + 1 }),
    lens_region_selected: ({ revision }) => { attempts.push(revision); return revision === 2; },
  });
  for (let i = 0; i < 2; i++) {
    fire('pointerdown', 4, 4);
    fire('pointerup', 100, 44);
    await flush();
  }
  assert.deepEqual(attempts, [1, 2]);
});

test('rejection after unplug waits for the new viewport and forgets the old scale', async () => {
  const attempts = [];
  const replacement = { ...display, revision: 5, monitor_count: 1, width: 1920, height: 1080, scale: 1 };
  const { fire, id, window, renderFrame } = await selector({
    lens_selector_meta: () => attempts.length ? replacement : display,
    lens_region_selected: r => { attempts.push({ ...r }); return r.revision === 5; },
  });
  fire('pointerdown', 20, 20);
  fire('pointermove', 400, 200);
  fire('pointerup', 100, 60);
  await flush();
  fire('pointerdown', 0, 0);
  fire('pointerup', 100, 60);
  assert.equal(attempts.length, 1);
  window.innerWidth = 1280;
  window.innerHeight = 720;
  renderFrame();
  await flush();
  assert.doesNotMatch(id('hint-sub').textContent, /Tab/);
  assert.equal(id('box').style.display, 'none');
  fire('pointerdown', 1200, 700);
  fire('pointermove', 1300, 800);
  renderFrame();
  assert.equal(id('size').textContent, '120 × 30 pt · 120 × 30 px');
  fire('pointerup', 1300, 800);
  assert.deepEqual(attempts, [
    { revision: 4, x: 20, y: 20, w: 80, h: 40 },
    { revision: 5, x: 1800, y: 1050, w: 120, h: 30 },
  ]);
});

test('prepared coordinates use one snapshot and reject non-finite input', () => {
  const view = { width: 960, height: 600 };
  const screen = { ...display };
  const anchor = point(10, 20);
  const select = selection.begin(anchor, view, screen);
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.equal(selection.begin(point(bad, 0), view, screen), null);
    assert.equal(selection.begin(anchor, { ...view, height: bad }, screen), null);
    assert.equal(selection.begin(anchor, view, { ...screen, width: bad }), null);
    assert.equal(select(point(100, bad)), null);
  }
  anchor.clientX = 500;
  view.width = 1200;
  screen.height = 1080;
  screen.min_width = 40;
  const result = select(point(26, 28));
  assert.deepEqual(result.region, { x: 15, y: 30, w: 24, h: 12 });
  assert.deepEqual(result.box, { left: 10, top: 20, width: 16, height: 8 });
  assert.equal(result.valid, true);
});

test('reuses an unchanged rounded result while preserving the minimum boundary', () => {
  const select = selection.begin(point(0, 0), { width: 1440, height: 900 }, display);
  const below = select(point(23.5, 11.5));
  const same = select(point(23.75, 11.75));
  assert.equal(below.valid, false);
  assert.strictEqual(same, below);
  const atMinimum = select(point(24, 12));
  assert.equal(atMinimum.valid, true);
  assert.notStrictEqual(atMinimum, below);
  assert.strictEqual(atMinimum.region, below.region);
  assert.strictEqual(atMinimum.box, below.box);
  assert.strictEqual(select(point(23.75, 11.75)), below);
  assert.equal(below.valid, false);
  assert.strictEqual(select(point(24, 12)), atMinimum);
  assert.equal(atMinimum.valid, true);
});

test('returning to either clipped endpoint reuses its snapshot without advancing on probes', () => {
  const view = { width: 960, height: 600 };
  const start = point(500, 300);
  const select = selection.begin(start, view, display);
  const corner = select(point(1000, 610));
  const inside = select(point(959.25, 599.25));
  assert.notDeepEqual(inside.region, corner.region);
  assert.equal(select.samePreview(960, 600), false);
  assert.equal(select.sameEndpoint(960, 600), false);
  assert.equal(select(point(NaN, 0)), null);
  assert.strictEqual(select(point(959.25, 599.25)), inside);
  for (let i = 0; i < 8; i++) {
    assert.strictEqual(select(point(960 + i, 600 + i)), corner);
    assert.equal(select.sameEndpoint(1000, 610), true);
    assert.strictEqual(select(point(959.25, 599.25)), inside);
  }
  // Recycling a slot must not change an earlier result or its nested objects.
  for (const end of [point(959.25, 0), point(-1, 600), point(0, 0)]) {
    assert.deepEqual(select(end), selection(start, end, view, display));
  }
  assert.deepEqual(corner, selection(start, point(960, 600), view, display));
  assert.deepEqual(inside, selection(start, point(959.25, 599.25), view, display));
});

test('the live selector rotates just two results without overwriting the displayed frame', async () => {
  const scripts = { 'lib/selection.js': `
    ${read('lib/selection.js')}
    const originalBegin = GlanceSelection.begin;
    window.mappings = [];
    GlanceSelection.begin = (...args) => {
      const map = originalBegin(...args);
      return Object.assign(event => {
        const result = map(event);
        window.mappings.push(result);
        return result;
      }, map);
    };
  ` };
  const { fire, window, renderFrame, sent } = await selector({}, scripts);
  const { mappings } = window;
  fire('pointerdown', 100, 100);
  for (const [x, y] of [[76, 88], [60, 50], [20, 20], [60, 50], [124, 112], [76, 88]]) {
    const previous = mappings.at(-1), snapshot = structuredClone(previous);
    fire('pointermove', x, y);
    renderFrame();
    assert.deepEqual(structuredClone(previous), snapshot);
    const mapped = mappings.at(-1);
    assert.deepEqual(structuredClone(mapped), selection(point(100, 100), point(x, y), display, display));
  }
  // Same rounded bounds but a different validity. Mutating the previous
  // slot here would also corrupt a subsequent hit on that exact endpoint.
  const atMinimum = mappings.at(-1);
  fire('pointerup', 76.01, 88);
  assert.equal(mappings.at(-1).valid, false);
  assert.equal(atMinimum.valid, true);
  assert.deepEqual(sent, []);
  assert.equal(mappings.length, 8);
  for (const get of [m => m, m => m.region, m => m.box]) {
    assert.equal(new Set(mappings.map(get)).size, 2);
  }
});

test('coalesced returns to the painted minimum preserve the next frame and raw release', async () => {
  const { fire, id, window, frameRequests, pendingFrames, renderFrame, sent } = await selector();
  window.innerWidth = 960;
  window.innerHeight = 600;
  const writes = trackSize(id('size'));
  for (const [x, y] of [[484.125, 292], [484, 292.125], [484, 292]]) {
    fire('pointerdown', 500, 300);
    fire('pointermove', 484, 292);
    renderFrame();
    const initial = writes(), frames = frameRequests();
    for (const [u, v] of [[484.125, 292], [484, 292.125], [484.25, 292.25]]) {
      fire('pointermove', 483.75, 291.75);
      fire('pointermove', u, v);
      assert.equal(pendingFrames(), 1);
      renderFrame();
      assert.equal(writes(), initial);
      assert.equal(id('size').textContent, '24 × 12 pt · 48 × 24 px');
    }
    assert.equal(frameRequests(), frames + 3);
    fire('pointermove', 483.75, 291.75);
    fire('pointermove', 480, 290);
    renderFrame();
    assert.equal(id('size').textContent, '30 × 15 pt · 60 × 30 px');
    fire('pointermove', 484.25, 292.25);
    renderFrame();
    fire('pointermove', 480, 290);
    fire('pointermove', 484, 292);
    renderFrame();
    fire('pointerup', x, y);
    if (x !== 484 || y !== 292) assert.deepEqual(sent, []);
  }
  assert.deepEqual(sent, [{ revision: 4, x: 726, y: 438, w: 24, h: 12 }]);
});

test('a return across the minimum checks both raw axes even with a pending frame', async () => {
  const { fire, id, window, renderFrame, sent } = await selector();
  window.innerWidth = 960;
  window.innerHeight = 600;
  for (const [x, y] of [[484.01, 292], [484, 292.01], [484, 292]]) {
    fire('pointerdown', 500, 300);
    fire('pointermove', x, y);
    renderFrame();
    assert.equal(id('size').textContent, '24 × 12 pt · 48 × 24 px');
    fire('pointermove', 460, 270);
    renderFrame();
    fire('pointermove', 400, 260);
    fire('pointerup', x, y);
    renderFrame();
    if (x !== 484 || y !== 292) assert.deepEqual(sent, []);
  }
  assert.deepEqual(sent, [{ revision: 4, x: 726, y: 438, w: 24, h: 12 }]);
});

test('holding any clipped corner skips bounds reads without hiding a change on either axis', () => {
  const view = { width: 960, height: 600 };
  for (const x of [0, 960]) for (const y of [0, 600]) {
    const select = selection.begin(point(480, 300), view, display, { reuseSlots: true });
    assert.equal(select.samePreview(x, y), false);
    const result = select(point(x, y));
    const region = result.region;
    let reads = 0;
    Object.defineProperty(result, 'region', { get() { reads++; return region; } });
    const dx = x ? 1 : -1, dy = y ? 1 : -1;
    assert.equal(select.samePreview(x + dx, y + dy), true);
    assert.equal(select.samePreview(x, y), true);
    assert.equal(reads, 0);
    assert.equal(select.samePreview(x - dx, y + dy), false);
    assert.equal(select.samePreview(x + dx, y - dy), false);
    assert.equal(select.sameEndpoint(x, y), true);
    assert.equal(select(point(x + dx, y + dy)), result);
  }
});

test('checking a clipped endpoint never advances the last mapping or rounds away sub-point moves', () => {
  const select = selection.begin(point(0, 0), { width: 960, height: 600 }, display);
  assert.equal(select.sameEndpoint(0, 0), false);
  const first = select(point(1000, 8));
  assert.equal(select.sameEndpoint(960, 8), true);
  assert.equal(select.sameEndpoint(959.99, 8), false);
  assert.equal(select.sameEndpoint(1000, 7.99), false);
  assert.equal(select.sameEndpoint(1001, 8), true);
  assert.strictEqual(select(point(960, 8)), first);
  const below = select(point(960, 7.99));
  assert.deepEqual(below.region, first.region);
  assert.equal(below.valid, false);
  assert.equal(first.valid, true);
  assert.equal(select.sameEndpoint(960, 8), false);
});

test('preview equality agrees with full mapping across fractional anchors, rounding noise and clipping', () => {
  for (const width of [853, 960, 1440, 1919]) {
    const view = { width, height: 701 };
    const at = (x, y) => point(x * width / display.width, y * view.height / display.height);
    for (const anchor of [at(0, 0), at(60, 45), at(60.5, 45.75), at(1440, 900)]) {
      const select = selection.begin(anchor, view, display);
      assert.equal(select.samePreview(0, 0), false);
      for (const [x, y] of [[0, 0], [36, 33], [60.5, 45.5], [84, 57], [1440, 900]]) {
        const end = at(x, y), painted = select(end);
        for (const delta of [-1.001, -1, -0.75, -1e-13, 0, 1e-13, 0.75, 1, 1.001]) {
          for (const next of [at(x + delta, y), at(x, y - delta), at(x - delta, y + delta)]) {
            const { region } = selection(anchor, next, view, display);
            const same = ['x', 'y', 'w', 'h'].every(k => region[k] === painted.region[k]);
            assert.equal(select.samePreview(next.clientX, next.clientY), same);
          }
        }
        assert.equal(select.sameEndpoint(end.clientX, end.clientY), true);
        assert.strictEqual(select(end), painted);
      }
    }
  }
});

test('preview cells cover both sides of the rounding tolerance and clipped fractional edges', () => {
  const view = { width: 853, height: 701 };
  for (const screen of [display, { ...display, width: 1440.5, height: 900.25 }]) {
    const at = (x, y) => point(x * view.width / screen.width, y * view.height / screen.height);
    const dx = 4 * Number.EPSILON * screen.width, dy = 4 * Number.EPSILON * screen.height;
    for (const anchor of [at(24, 12), at(24.25, 12.75), at(screen.width, screen.height)]) {
      const select = selection.begin(anchor, view, screen);
      for (const [x, y] of [[0, 0], [23, 11], [24, 12], [25, 13], [48, 24], [1440, 900]]) {
        for (const offset of [-0.25, 0, 0.25, 1]) {
          const end = at(x + offset, y + offset);
          const painted = select(end);
          for (const step of [-2, -1, -0.5, 0, 0.5, 1, 2]) {
            const near = at(x + step * dx, y - step * dy);
            for (const next of [point(near.clientX, end.clientY), point(end.clientX, near.clientY), near]) {
              const r = selection(anchor, next, view, screen).region;
              const same = ['x', 'y', 'w', 'h'].every(k => r[k] === painted.region[k]);
              assert.equal(select.samePreview(next.clientX, next.clientY), same);
            }
          }
          assert.strictEqual(select(end), painted);
        }
      }
    }
  }
});

test('micro-moves can skip rounding without accepting a release below either minimum', async () => {
  const scripts = { 'lib/selection.js': `
    window.roundCalls = 0;
    const roundPoint = Math.round;
    Math.round = value => { window.roundCalls++; return roundPoint(value); };
    ${read('lib/selection.js')}
    Math.round = roundPoint;
  ` };
  const { frameRequests: frames, window, fire, renderFrame, sent } = await selector({}, scripts);
  for (const [x, y] of [[75.99, 87], [75, 87.99], [75, 87]]) {
    fire('pointerdown', 99, 99);
    fire('pointermove', 75, 87);
    renderFrame();
    const calls = window.roundCalls, before = frames();
    assert.ok(calls > 0);
    for (let i = 1; i <= 16; i++) fire('pointermove', 75 + i / 20, 87 + i / 20);
    assert.equal(frames(), before);
    assert.equal(window.roundCalls, calls);
    fire('pointerup', x, y);
    if (x !== 75 || y !== 87) assert.deepEqual(sent, []);
  }
  assert.deepEqual(sent, [{ revision: 4, x: 75, y: 87, w: 24, h: 12 }]);
});

test('each axis retains its own raw minimum when the other moves or clips', () => {
  const select = selection.begin(point(100, 80), { width: 960, height: 600 }, display);
  const atLimit = select(point(116, 88));
  assert.equal(atLimit.valid, true);
  for (const [x, y, valid] of [
    [115.99, 88, false], [115.99, 87.99, false], [116, 87.99, false], [116, 88, true],
  ]) {
    const next = select(point(x, y));
    assert.deepEqual(next.region, { x: 150, y: 120, w: 24, h: 12 });
    assert.equal(next.valid, valid);
  }
  const corner = select(point(1100, -100));
  assert.strictEqual(select(point(960, 0)), corner);
  assert.deepEqual(select(point(84, -10)).region, { x: 126, y: 0, w: 24, h: 120 });
  assert.deepEqual(select(point(84, 100)).region, { x: 126, y: 120, w: 24, h: 30 });
  assert.deepEqual(corner.region, { x: 150, y: 0, w: 1290, h: 120 });
  assert.deepEqual(atLimit.box, { left: 100, top: 80, width: 16, height: 8 });
});

test('four drag directions agree at all edges across scales and viewport zoom', () => {
  for (const scale of [1, 1.25, 1.5, 2]) {
    for (const zoom of [0.5, 1, 1.25, 1.5, 2]) {
      const view = { width: display.width / zoom, height: display.height / zoom };
      for (const x of [-50, 0, 0.5, 1000.75]) {
        for (const y of [-5, 0, 0.5, 700.25]) {
          const left = x / zoom, top = y / zoom;
          const right = 1500 / zoom, bottom = 935 / zoom;
          for (const [a,b] of [[left,right],[right,left]]) {
            for (const [c,d] of [[top,bottom],[bottom,top]]) {
              const r = selection(point(a,c), point(b,d), view, { ...display, scale });
              const px = Math.max(0, Math.floor(x)), py = Math.max(0, Math.floor(y));
              assert.equal(r.valid, true);
              assert.deepEqual(r.region, { x: px, y: py, w: 1440 - px, h: 900 - py });
            }
          }
        }
      }
    }
  }
});

test('fractional viewport ratios preserve exact point edges and the 24 × 12 minimum', () => {
  for (const width of [1280, 1440, 1728, 1920, 2560]) {
    for (const css of [801, 853, 935, 1067, 1291, 1599, 1728]) {
      const view = { width: css, height: 701 };
      const screen = { ...display, width };
      for (let x = 1; x < width - 48; x += 7) {
        const p = (x, y) => point(x * css / width, y * view.height / screen.height);
        const r = selection(p(x, 33), p(x + 24, 45), view, screen);
        assert.deepEqual(r.region, { x, y: 33, w: 24, h: 12 });
        assert.equal(r.valid, true);
        assert.equal(selection(p(x + 0.1, 33.2), p(x + 24.1, 45.2), view, screen).valid, true);
        assert.equal(selection(p(x, 33), p(x + 23.9999, 45), view, screen).valid, false);
      }
    }
  }
});
