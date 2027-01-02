// The caller supplies monotonic milliseconds. A delayed tick can cross a
// break, but never starts another work interval without an explicit resume.
(function (root) {
  'use strict';
  const presets = [[10, 2], [25, 5], [5, 1]];

  function createClock([work, rest], now) {
    const interval = work * 60000, recovery = rest * 60000;
    let phase = 'running', beforeFinish, last = now, remaining = interval, active = 0, breaks = 0;
    return function step(action, at) {
      const delta = Math.max(0, at - last);
      last = Math.max(last, at);
      if (phase === 'running') {
        active += Math.min(delta, remaining);
        remaining -= delta;
        if (remaining <= 0) {
          breaks++;
          remaining += recovery;
          phase = 'break';
        }
      } else if (phase === 'break') remaining -= delta;
      if (phase === 'break' && remaining <= 0) {
        remaining = 0;
        phase = 'ready';
      }
      if (action === 'finish' && phase !== 'finished') {
        beforeFinish = phase;
        phase = 'finished';
      } else if (action === 'undo' && phase === 'finished') {
        phase = beforeFinish;
      } else if (action === 'pause' && phase === 'running') phase = 'paused';
      else if (action === 'resume' && ['paused', 'break', 'ready'].includes(phase)) {
        // Pausing preserves the current interval. A break starts a fresh one.
        if (phase !== 'paused') remaining = interval;
        phase = 'running';
      }
      return { phase, remaining, active, breaks };
    };
  }

  function countdown(ms) {
    const seconds = Math.ceil(ms / 1000);
    return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  }

  const api = { presets, createClock, countdown };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceReviewFocus = api;
})(globalThis);
