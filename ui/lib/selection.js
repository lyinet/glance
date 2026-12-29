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
    return value <= 0 ? 0 : value > limit ? limit : value;
  }

  function lower(b, a, low) {
    return b < a ? floor(b) : low;
  }
  function upper(b, a, high, limit) {
    return b < a ? high : min(ceil(b), limit);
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
    // A pointer can move back and forth across a screen edge. Keep the
    // last two distinct clipped endpoints for this drag, including validity.
    let last = { x: NaN, y: NaN, result: null };
    let prior = { x: NaN, y: NaN, result: null };
    function select({ clientX, clientY }) {
      if (!finite(clientX) || !finite(clientY)) return null;
      const cx = clip(clientX, cssWidth), cy = clip(clientY, cssHeight);
      // Outside the viewport many different events clip to the same endpoint.
      // Comparing rounded bounds here would miss changes in minimum-size validity.
      if (cx === last.x && cy === last.y) return last.result;
      // Rotate the slots, never mutate a result held by the preview.
      const next = prior;
      prior = last;
      last = next;
      if (cx === last.x && cy === last.y) return last.result;
      last.x = cx;
      last.y = cy;
      const bx = point(cx, xRatio, dx), by = point(cy, yRatio, dy);
      const x = lower(bx, ax, left), y = lower(by, ay, top);
      const w = upper(bx, ax, right, width) - x;
      const h = upper(by, ay, bottom, height) - y;
      const valid = abs(ax - bx) + dx >= min_width && abs(ay - by) + dy >= min_height;
      const previous = prior.result;
      if (previous && previous.region.x === x && previous.region.y === y &&
        previous.region.w === w && previous.region.h === h) {
        // Crossing a minimum can change validity without changing the preview.
        last.result = previous.valid === valid ? previous
          : { region: previous.region, valid, box: previous.box };
        return last.result;
      }
      last.result = {
        region: { x, y, w, h },
        valid,
        box: {
          left: x * cssWidth / width, top: y * cssHeight / height,
          width: w * cssWidth / width, height: h * cssHeight / height,
        },
      };
      return last.result;
    }
    // Exact endpoint equality includes clipping and preserves minimum-size validity.
    select.sameEndpoint = (x, y) => clip(x, cssWidth) === last.x && clip(y, cssHeight) === last.y;
    // A preview has no validity indicator. Leave the exact endpoint alone
    // so select() still checks the unrounded distance on release.
    select.samePreview = (x, y) => {
      if (!last.result) return false;
      const cx = clip(x, cssWidth), r = last.result.region;
      // Crossing a fractional anchor can preserve both edges. Check the
      // origin as well as the span so a reversal never hides a moved box.
      if (cx !== last.x) {
        const bx = point(cx, xRatio, dx);
        if (lower(bx, ax, left) !== r.x || upper(bx, ax, right, width) - r.x !== r.w) return false;
      }
      const cy = clip(y, cssHeight);
      if (cy === last.y) return true;
      const by = point(cy, yRatio, dy);
      return lower(by, ay, top) === r.y && upper(by, ay, bottom, height) - r.y === r.h;
    };
    return select;
  }
  function selection(start, end, view, screen) {
    return begin(start, view, screen)?.(end) ?? null;
  }
  selection.begin = begin;
  if (typeof module !== 'undefined' && module.exports) module.exports = selection;
  else root.GlanceSelection = selection;
})(globalThis);
