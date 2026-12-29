// CSS coordinates → display-local points. Never multiply the -R rectangle by DPR.
(function (root) {
  'use strict';
  const { abs, ceil, floor, min, round } = Math;
  const { isFinite: finite } = Number;

  // Correct only floating-point noise from a CSS → point round trip.
  function point(value, ratio, tolerance) {
    const pts = value * ratio, nearest = round(pts);
    return abs(pts - nearest) <= tolerance ? nearest : pts;
  }
  function clip(value, limit) {
    return value <= 0 ? 0 : min(value, limit);
  }

  // Freeze the viewport and anchor for this drag. Switching screens or
  // resizing the viewport discards the whole mapping.
  function begin(start, view, screen) {
    const { width, height, min_width, min_height } = screen;
    const { width: cssWidth, height: cssHeight } = view;
    if (![width, height, cssWidth, cssHeight, min_width, min_height]
      .every(v => finite(v) && v > 0)) return null;
    const { clientX, clientY } = start;
    if (!finite(clientX) || !finite(clientY)) return null;
    const xRatio = width / cssWidth, yRatio = height / cssHeight;
    const dx = 4 * Number.EPSILON * width, dy = 4 * Number.EPSILON * height;
    const ax = point(clip(clientX, cssWidth), xRatio, dx);
    const ay = point(clip(clientY, cssHeight), yRatio, dy);
    // Precompute both outward edges of the fixed anchor for direction changes.
    const left = floor(ax), top = floor(ay);
    const right = min(ceil(ax), width), bottom = min(ceil(ay), height);
    const last = { x: NaN, y: NaN };
    let previous;
    function select({ clientX, clientY }) {
      if (!finite(clientX) || !finite(clientY)) return null;
      const cx = clip(clientX, cssWidth), cy = clip(clientY, cssHeight);
      // Outside the viewport many different events clip to the same endpoint.
      // Comparing rounded bounds here would miss changes in minimum-size validity.
      if (cx === last.x && cy === last.y) return previous;
      last.x = cx;
      last.y = cy;
      const bx = point(cx, xRatio, dx), by = point(cy, yRatio, dy);
      const x = bx < ax ? floor(bx) : left, y = by < ay ? floor(by) : top;
      const w = (bx < ax ? right : min(ceil(bx), width)) - x;
      const h = (by < ay ? bottom : min(ceil(by), height)) - y;
      const valid = abs(ax - bx) + dx >= min_width && abs(ay - by) + dy >= min_height;
      if (previous && previous.region.x === x && previous.region.y === y &&
        previous.region.w === w && previous.region.h === h && previous.valid === valid) {
        return previous;
      }
      previous = {
        region: { x, y, w, h },
        valid,
        box: {
          left: x * cssWidth / width, top: y * cssHeight / height,
          width: w * cssWidth / width, height: h * cssHeight / height,
        },
      };
      return previous;
    }
    // The last mapped endpoint describes the preview, including any clipping.
    select.sameEndpoint = (x, y) => clip(x, cssWidth) === last.x && clip(y, cssHeight) === last.y;
    return select;
  }
  function selection(start, end, view, screen) {
    return begin(start, view, screen)?.(end) ?? null;
  }
  selection.begin = begin;
  if (typeof module !== 'undefined' && module.exports) module.exports = selection;
  else root.GlanceSelection = selection;
})(globalThis);
