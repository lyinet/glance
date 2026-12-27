const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush, read } = require('./ui-harness.js');
const selection = require('../ui/lib/selection.js');

const display = {
  revision: 4, monitor_count: 2, width: 1440, height: 900,
  scale: 2, min_width: 24, min_height: 12,
};
const point = (clientX, clientY) => ({ clientX, clientY });

async function selector(overrides = {}) {
  const sent = [];
  let canceled = 0;
  const ui = await start('selector', {}, {
    lens_selector_meta: () => display,
    lens_region_selected: r => { sent.push({ ...r }); return true; },
    lens_select_cancel: () => { canceled++; },
    ...overrides,
  });
  const fire = (type, x, y, extra) => ui.window.dispatchEvent({
    type, button: 0, pointerId: 7, ...point(x, y), ...extra,
  });
  const key = key => fire('keydown', 0, 0, { key, preventDefault() {} });
  return { ...ui, fire, key, sent, canceled: () => canceled };
}

test('Retina drag in reverse direction shares one snapped rectangle with preview and IPC', async () => {
  const { fire, sent, id, emit, locale } = await selector();
  assert.equal(locale(), 'en');
  fire('pointerdown', 110.5, 51.25);
  fire('pointermove', 10.25, 20.75);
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

test('CSS viewport scaling and fractional backing scale are independent', async () => {
  const { fire, sent, window, id } = await selector({
    lens_selector_meta: () => ({ ...display, scale: 1.5, monitor_count: 1 }),
  });
  window.innerWidth = 960;
  window.innerHeight = 600;
  assert.doesNotMatch(id('hint-sub').textContent, /Tab/);
  window.devicePixelRatio = 2.25;
  fire('pointerdown', 800, 550);
  fire('pointermove', 1260, 725);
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
  fire('pointerdown', 1400, 800);
  fire('pointermove', 1820, 840);
  assert.equal(id('size').textContent, '420 × 40 pt · 420 × 40 px');
  fire('pointerup', 1820, 840);
  assert.deepEqual(sent, [{ revision: 5, x: 1400, y: 800, w: 420, h: 40 }]);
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
