// CSS coordinates → display-local points. Never multiply the -R rectangle by DPR.
(function (root) {
  'use strict';
  // A CSS → point round trip can land a few ulps either side of an
  // integer edge. Correct only that noise before rounding outwards.
  function point(value, extent, css, tolerance) {
    const pts = Math.max(0, Math.min(css, value)) * extent / css;
    const nearest = Math.round(pts);
    return Math.abs(pts - nearest) <= tolerance ? nearest : pts;
  }

  // Freeze the viewport and anchor for this drag. Switching screens or
  // resizing the viewport discards the whole mapping.
  function begin(start, view, screen) {
    const { width, height, min_width, min_height } = screen;
    const { width: cssWidth, height: cssHeight } = view;
    if (![width, height, cssWidth, cssHeight, min_width, min_height]
      .every(v => Number.isFinite(v) && v > 0)) return null;
    if (!Number.isFinite(start.clientX) || !Number.isFinite(start.clientY)) return null;
    const dx = 4 * Number.EPSILON * width, dy = 4 * Number.EPSILON * height;
    const ax = point(start.clientX, width, cssWidth, dx);
    const ay = point(start.clientY, height, cssHeight, dy);
    return end => {
      if (!Number.isFinite(end.clientX) || !Number.isFinite(end.clientY)) return null;
      const bx = point(end.clientX, width, cssWidth, dx);
      const by = point(end.clientY, height, cssHeight, dy);
      const x = Math.floor(Math.min(ax, bx)), y = Math.floor(Math.min(ay, by));
      const w = Math.min(Math.ceil(Math.max(ax, bx)), width) - x;
      const h = Math.min(Math.ceil(Math.max(ay, by)), height) - y;
      return {
        region: { x, y, w, h },
        valid: Math.abs(ax - bx) + dx >= min_width && Math.abs(ay - by) + dy >= min_height,
        box: {
          left: x * cssWidth / width, top: y * cssHeight / height,
          width: w * cssWidth / width, height: h * cssHeight / height,
        },
      };
    };
  }
  function selection(start, end, view, screen) {
    return begin(start, view, screen)?.(end) ?? null;
  }
  selection.begin = begin;
  if (typeof module !== 'undefined' && module.exports) module.exports = selection;
  else root.GlanceSelection = selection;
})(globalThis);
