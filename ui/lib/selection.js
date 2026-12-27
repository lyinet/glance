// CSS coordinates → display-local points. Never multiply the -R rectangle by DPR.
(function (root) {
  'use strict';
  function selection(start, end, view, screen) {
    const { width, height, min_width, min_height } = screen;
    if (![width, height, view.width, view.height, min_width, min_height]
      .every(v => Number.isFinite(v) && v > 0)) return null;
    if (![start.clientX, start.clientY, end.clientX, end.clientY].every(Number.isFinite)) return null;
    // A CSS → point round trip can land a few ulps either side of an
    // integer edge. Correct only that noise before rounding outwards.
    const tolerance = extent => 4 * Number.EPSILON * extent;
    const point = (value, extent, css) => {
      const pts = Math.max(0, Math.min(css, value)) * extent / css;
      const nearest = Math.round(pts);
      return Math.abs(pts - nearest) <= tolerance(extent) ? nearest : pts;
    };
    const a = point(start.clientX, width, view.width);
    const b = point(end.clientX, width, view.width);
    const c = point(start.clientY, height, view.height);
    const d = point(end.clientY, height, view.height);
    const x = Math.floor(Math.min(a, b)), y = Math.floor(Math.min(c, d));
    const w = Math.min(Math.ceil(Math.max(a, b)), width) - x;
    const h = Math.min(Math.ceil(Math.max(c, d)), height) - y;
    return {
      region: { x, y, w, h },
      valid: Math.abs(a - b) + tolerance(width) >= min_width
        && Math.abs(c - d) + tolerance(height) >= min_height,
      box: {
        left: x * view.width / width, top: y * view.height / height,
        width: w * view.width / width, height: h * view.height / height,
      },
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = selection;
  else root.GlanceSelection = selection;
})(globalThis);
