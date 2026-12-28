// Each playback owns one native utterance at a time. Only the text plan is reusable.
(function (root) {
  'use strict';

  const CHUNK = 220; // UTF-16 units, except for a single longer grapheme
  const CACHE_ENTRIES = 8;
  const CACHE_TEXT_LIMIT = 8192;
  const sentenceEnd = /[。！？]+[」』”’）]*|[.!?]+["'”’)]*(?=\s|$)|[\r\n]+/gu;
  // From Hiragana up to the surrogate range, no code unit can match a
  // sentence or soft break. nextPart still checks the grapheme at the cut.
  const unbroken = /^[\u3040-\ud7ff]+$/;
  const softBreak = /[\s,;，、；：]/u;
  // Adjacent ordinary letters, syllables and punctuation cannot share a grapheme.
  const simple = /[\n -~、。「」『』“”‘’（）ぁ-ゖァ-ヺ一-鿿가-힣！？]/u;
  const tick = Promise.resolve();
  let segmenter;

  function nextEnd(text, start) {
    // Look one character ahead so the end of the sample isn't a false full stop.
    const sample = text.slice(start, start + CHUNK + 1);
    if (sample.length > CHUNK && unbroken.test(sample)) return start + CHUNK;
    // Use the match end directly, without allocating a result array per sentence.
    sentenceEnd.lastIndex = 0;
    if (sentenceEnd.test(sample) && sentenceEnd.lastIndex <= CHUNK) {
      return start + sentenceEnd.lastIndex;
    }
    if (sample.length <= CHUNK) return text.length;
    if (softBreak.test(sample)) {
      for (let cut = CHUNK; cut > 0; cut--) {
        if (softBreak.test(sample[cut - 1])) return start + cut;
      }
    }
    return start + CHUNK;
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
      const start = job.start;
      let part = saved?.[job.index];
      if (!part) {
        let end = nextEnd(text, start);
        if (end < text.length && !(simple.test(text[end - 1]) && simple.test(text[end]))) {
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

    function stop() {
      if (!active) return;
      const job = active;
      active = null; // cancel() can fire error or end synchronously.
      if (job.current) {
        job.current.onend = job.current.onerror = null;
        try { job.synth.cancel(); } catch { /* Keep navigation usable if speech is unavailable. */ }
      }
      onChange(job.channel);
    }

    function finish(job, utterance, failed) {
      if (active !== job || job.current !== utterance) return;
      utterance.onend = utterance.onerror = null;
      job.current = null;
      if (failed) {
        active = null;
        onChange(job.channel);
        onError();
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
          onChange(job.channel);
          return;
        }
        const utterance = new host.SpeechSynthesisUtterance(part.text);
        utterance.lang = speechLanguage(part, job.voice);
        job.current = utterance;
        utterance.onend = () => finish(job, utterance, false);
        utterance.onerror = () => finish(job, utterance, true);
        job.synth.speak(utterance);
      } catch {
        // A synchronous error callback may have already ended or replaced this job.
        if (active !== job) return;
        stop();
        onError();
      }
    }

    return {
      get speaking() { return active !== null; },
      get channel() { return active?.channel; },
      start(text, { channel = 'source', targetLang } = {}) {
        stop();
        const job = {
          synth: host.speechSynthesis, current: null, channel, voice: targetVoice(targetLang),
          text, saved: cachedParts(text), start: 0, index: 0, advance: () => advance(job),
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
