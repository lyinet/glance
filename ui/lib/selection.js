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

  // The moving point must stay inside the painted interval. At an edge
  // not supplied by the anchor it must also stay in the outermost point.
  // Compare distances just as point() does, without rounding the tolerance
  // into the boundary. A fractional display edge caps the last whole cell.
  function sameSpan(p, tolerance, low, span, anchorLow, anchorHigh) {
    const high = ceil(low + span);
    return low - p <= tolerance && p - high <= tolerance &&
      (low === anchorLow || low + 1 - p > tolerance) &&
      (high === anchorHigh || p - (high - 1) > tolerance);
  }

  // Freeze the viewport and anchor for this drag. Switching screens or
  // resizing the viewport discards the whole mapping. With reuseSlots the
  // returned result is borrowed until the next distinct endpoint is drawn.
  function begin(start, view, screen, { reuseSlots = false } = {}) {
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
    const anchorRight = ceil(ax), anchorBottom = ceil(ay);
    const right = min(anchorRight, width), bottom = min(anchorBottom, height);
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
      // Rotate before writing so the currently displayed result stays intact.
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
      if (!reuseSlots && previous && previous.region.x === x && previous.region.y === y &&
        previous.region.w === w && previous.region.h === h) {
        // Crossing a minimum can change validity without changing the preview.
        last.result = previous.valid === valid ? previous
          : { region: previous.region, valid, box: previous.box };
        return last.result;
      }
      // Only the live overlay borrows these objects. Other callers keep
      // permanent snapshots, even after both endpoint slots have rotated.
      const result = (reuseSlots && last.result) || { region: {}, valid: false, box: {} };
      const { region, box } = result;
      region.x = x;
      region.y = y;
      region.w = w;
      region.h = h;
      result.valid = valid;
      box.left = x * cssWidth / width;
      box.top = y * cssHeight / height;
      box.width = w * cssWidth / width;
      box.height = h * cssHeight / height;
      last.result = result;
      return result;
    }
    // Exact endpoint equality includes clipping and preserves minimum-size validity.
    select.sameEndpoint = (x, y) => clip(x, cssWidth) === last.x && clip(y, cssHeight) === last.y;
    // A preview has no validity indicator. Leave the exact endpoint alone
    // so select() still checks the unrounded distance on release.
    select.samePreview = (x, y) => {
      const { result } = last;
      if (!result) return false;
      // Holding a clipped corner needs no reads of the painted region.
      const cx = clip(x, cssWidth);
      if (cx !== last.x) {
        const r = result.region;
        if (!sameSpan(cx * xRatio, dx, r.x, r.w, left, anchorRight)) return false;
      }
      const cy = clip(y, cssHeight);
      if (cy === last.y) return true;
      const r = result.region;
      return sameSpan(cy * yRatio, dy, r.y, r.h, top, anchorBottom);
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
