// Each playback owns one native utterance at a time. Only the text plan is reusable.
(function (root) {
  'use strict';

  const CHUNK = 220; // UTF-16 units, except for a single longer grapheme
  const CACHE_ENTRIES = 8;
  const CACHE_TEXT_LIMIT = 8192;
  // Only the last ASCII mark in a run can precede closing quotes and whitespace
  // or EOF. We use the match end, so earlier marks stay in the spoken text.
  const sentenceEnd = /[。！？]+[」』”’）]*|[.!?]["'”’)]*(?=\s|$)|[\r\n]+/g;
  // From Hiragana up to the surrogate range, no code unit can match a
  // sentence or soft break. nextPart still checks the grapheme at the cut.
  const unbrokenPrefix = /[\u3040-\ud7ff]+/y;
  const softBreak = /[\s,;，、；：]/g;
  // A full window has one lookahead unit. Require it after the separator.
  // Sticky matching gives the greedy scan a single starting point, even on a miss.
  const finalSoftBreak = new RegExp('.*' + softBreak.source + '(?=.)', 'sy');
  // Include JS whitespace except CR (handled separately to protect CRLF).
  // Exclude joiners and combining tone marks. Halfwidth punctuation and kana
  // stop at U+FF9D because U+FF9E and U+FF9F attach to the preceding character.
  const simpleUnit = /[\t-\f -~\u00a0\u1680\u2000-\u200a\u2010-\u2029\u202f\u205f\u3000-\u301fぁ-ゖァ-ヺ一-鿿가-힣\ufeff\uff01-\uff5e\uff61-\uff9d]/;
  const simplePair = new RegExp(simpleUnit.source + '{2}', 'y');
  // A simple left neighbour rules out a preceding ZWJ, Prepend or regional
  // indicator. Russian letters, circled numbers, icons and flags can start a
  // grapheme here. A following accent or variation selector still needs a check.
  const beforeKnownStart = new RegExp(simpleUnit.source + /[А-Яа-яЁё①-⑳\p{Extended_Pictographic}\p{Regional_Indicator}]/u.source, 'uy');
  const tick = Promise.resolve();
  let segmenter;

  function lastSoftBreak(sample, from) {
    softBreak.lastIndex = from;
    let cut = 0;
    // The extra code unit is lookahead only, even when it's a separator.
    while (softBreak.test(sample) && softBreak.lastIndex <= CHUNK) {
      const next = softBreak.lastIndex;
      // Two breaks in the first half suggest many more. Find the last one
      // in a single greedy match, keeping the second break on a miss.
      if (cut && next <= CHUNK / 2) {
        finalSoftBreak.lastIndex = next;
        return finalSoftBreak.test(sample) ? finalSoftBreak.lastIndex : next;
      }
      cut = next;
    }
    return cut;
  }

  function nextEnd(text, start, first) {
    // Look one character ahead so the end of the sample isn't a false full stop.
    const sample = text.slice(start, start + CHUNK + 1);
    // Skip the known separator-free prefix in both searches. A miss leaves the cursor at zero.
    unbrokenPrefix.lastIndex = 0;
    if (first >= 0x3040) unbrokenPrefix.test(sample);
    const from = unbrokenPrefix.lastIndex;
    if (from >= CHUNK) return start + CHUNK;
    // Use the match end directly, without allocating a result array per sentence.
    sentenceEnd.lastIndex = from;
    if (sentenceEnd.test(sample) && sentenceEnd.lastIndex <= CHUNK) {
      return start + sentenceEnd.lastIndex;
    }
    if (sample.length <= CHUNK) return text.length;
    if (sample.charCodeAt(CHUNK - 1) === 32) return start + CHUNK; // ASCII space
    // Most words end near the cut. Search earlier only if the tail misses.
    const tail = CHUNK - 8;
    const nearEnd = from < tail && lastSoftBreak(sample, tail);
    return start + (nearEnd || lastSoftBreak(sample, from) || CHUNK);
  }

  function isSimpleBoundary(text, end) {
    // Sticky matching must check this exact pair, never a later pair.
    simplePair.lastIndex = end - 1;
    if (simplePair.test(text) || isLineBoundary(text, end)) return true;
    beforeKnownStart.lastIndex = end - 1;
    return beforeKnownStart.test(text);
  }

  function isLineBoundary(text, end) {
    // CR and LF force grapheme boundaries on both sides, except inside CRLF.
    const left = text.charCodeAt(end - 1);
    const right = text.charCodeAt(end);
    if (left === 13) return right !== 10;
    return left === 10 || right === 13 || right === 10;
  }

  function segmentLanguage(saved, chunk, guessLanguage) {
    // The last spoken part can belong to a prefix cached before cancellation.
    for (let i = saved.length - 1; i >= 0; i--) {
      const { text, lang } = saved[i];
      if (!text) continue;
      // Reject different endings before comparing a long common prefix.
      if (text.charCodeAt(text.length - 1) === chunk.charCodeAt(chunk.length - 1) && text === chunk) return lang;
      break;
    }
    return guessLanguage(chunk);
  }

  // Each job walks the cached prefix, extending it only when speech reaches it.
  function nextPart(job, guessLanguage) {
    const { text, saved } = job;
    while (job.start < text.length) {
      let part = saved?.[job.index];
      if (!part) {
        // A line break left after punctuation would form a silent part on its
        // own. Skip only CR/LF here: spaces count towards the next 220 units.
        let start = job.start;
        let first = text.charCodeAt(start);
        while (first === 10 || first === 13) first = text.charCodeAt(++start);
        let end = nextEnd(text, start, first);
        if (end < text.length && !isSimpleBoundary(text, end)) {
          if (typeof Intl.Segmenter === 'function') {
            segmenter ??= new Intl.Segmenter('en', { granularity: 'grapheme' });
            job.graphemes ??= segmenter.segment(text);
            const { index, segment } = job.graphemes.containing(end);
            end = index > start ? index : index + segment.length;
          } else if (/[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) {
            end--;
          }
        }
        const chunk = text.slice(start, end).trim();
        const lang = chunk && (saved && text.length > CHUNK * 8
          ? segmentLanguage(saved, chunk, guessLanguage)
          : guessLanguage(chunk));
        part = { end, text: chunk, lang, neutral: undefined };
        saved?.push(part);
      }
      job.index++;
      job.start = part.end;
      if (part.text) return part;
    }
  }

  function targetVoice(targetLang) {
    switch (targetLang) {
      case 'zh-CN': case 'zh-TW': return targetLang;
      case 'ja': return 'ja-JP';
      case 'ko': return 'ko-KR';
    }
  }

  // Cache only script information. The same text may be replayed in another voice.
  function speechLanguage(part, voice) {
    if (!voice) return part.lang;
    if (part.lang === 'zh-CN') return voice;
    if (part.lang === 'en-US') {
      part.neutral ??= !/\p{L}/u.test(part.text);
      if (part.neutral) return voice;
    }
    return part.lang;
  }

  function createQueue({ guessLanguage, onChange, onError, host = root }) {
    const cache = new Map();
    let active = null;
    let latest;

    function cachedParts(text) {
      if (text.length > CACHE_TEXT_LIMIT) return;
      const saved = cache.get(text);
      // Immediate replays are already last in insertion order.
      if (saved && saved === latest) return saved;
      if (saved) cache.delete(text);
      latest = saved || [];
      cache.set(text, latest);
      if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      return latest;
    }

    function notify(job, reason) {
      onChange(job.channel);
      if (job.onFinish) job.onFinish(reason);
      else if (reason === 'failed') onError();
    }

    function stop(reason = 'canceled') {
      if (!active) return;
      const job = active;
      active = null; // cancel() can fire error or end synchronously.
      if (job.current) {
        job.current.onend = job.current.onerror = null;
        try { job.synth.cancel(); } catch { /* Keep navigation usable if speech is unavailable. */ }
      }
      notify(job, reason);
    }

    function finish(job, utterance, failed) {
      if (active !== job || job.current !== utterance) return;
      utterance.onend = utterance.onerror = null;
      job.current = null;
      if (failed) {
        active = null;
        notify(job, 'failed');
      } else {
        // Leave the native callback before submitting the next utterance.
        tick.then(job.advance);
      }
    }

    function advance(job) {
      if (active !== job) return;
      try {
        const part = nextPart(job, guessLanguage);
        if (!part) {
          active = null;
          notify(job, 'ended');
          return;
        }
        const utterance = new host.SpeechSynthesisUtterance(part.text);
        utterance.lang = speechLanguage(part, job.voice);
        if (job.rate !== undefined) utterance.rate = job.rate;
        job.current = utterance;
        utterance.onend = () => finish(job, utterance, false);
        utterance.onerror = () => finish(job, utterance, true);
        job.synth.speak(utterance);
      } catch {
        // A synchronous error callback may have already ended or replaced this job.
        if (active !== job) return;
        stop('failed');
      }
    }

    return {
      get speaking() { return active !== null; },
      get channel() { return active?.channel; },
      start(text, { channel = 'source', targetLang, rate, onFinish } = {}) {
        stop();
        const job = {
          synth: host.speechSynthesis, current: null, channel, voice: targetVoice(targetLang), rate, onFinish,
          // Keep the job shape stable while leaving grapheme indexing lazy.
          text, saved: cachedParts(text), graphemes: undefined, start: 0, index: 0,
          advance: () => advance(job),
        };
        active = job;
        onChange(channel);
        advance(job);
      },
      stop,
      clear() { stop(); cache.clear(); latest = undefined; },
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createQueue };
  else root.GlanceSpeech = { createQueue };
})(globalThis);
