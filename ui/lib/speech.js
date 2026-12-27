// Each playback owns one native utterance at a time. Only the text plan is reusable.
(function (root) {
  'use strict';

  const CHUNK = 220; // UTF-16 units, except for a single longer grapheme
  const CACHE_ENTRIES = 8;
  const CACHE_TEXT_LIMIT = 8192;
  const sentenceEnd = /[。！？]+[」』”’）]*|[.!?]+["'”’)]*(?=\s|$)|[\r\n]+/u;
  const softBreak = /[\s,;，、；：]/u;
  // Adjacent ordinary letters, syllables and punctuation cannot share a grapheme.
  const simple = /[\n -~、。ぁ-ゖァ-ヺ一-鿿가-힣！？]/u;
  let segmenter;

  function nextEnd(text, start) {
    // Look one character ahead so the end of the sample isn't a false full stop.
    const sample = text.slice(start, start + CHUNK + 1);
    const match = sentenceEnd.exec(sample);
    if (match && match.index + match[0].length <= CHUNK) {
      return start + match.index + match[0].length;
    }
    if (sample.length <= CHUNK) return text.length;
    if (softBreak.test(sample)) {
      for (let cut = CHUNK; cut > 0; cut--) {
        if (softBreak.test(sample[cut - 1])) return start + cut;
      }
    }
    return start + CHUNK;
  }

  function* plan(text, saved, guessLanguage) {
    let graphemes;
    let start = 0;
    for (let i = 0; start < text.length; i++) {
      let part = saved?.[i];
      if (!part) {
        let end = nextEnd(text, start);
        if (end < text.length && !(simple.test(text[end - 1]) && simple.test(text[end]))) {
          if (typeof Intl.Segmenter === 'function') {
            segmenter ??= new Intl.Segmenter('en', { granularity: 'grapheme' });
            graphemes ??= segmenter.segment(text);
            const { index, segment } = graphemes.containing(end);
            end = index > start ? index : index + segment.length;
          } else if (/[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) {
            end--;
          }
        }
        const chunk = text.slice(start, end).trim();
        part = { end, text: chunk, lang: chunk && guessLanguage(chunk) };
        saved?.push(part);
      }
      start = part.end;
      if (part.text) yield part;
    }
  }

  function createQueue({ guessLanguage, onChange, onError, host = root }) {
    const cache = new Map();
    let active = null;

    function parts(text) {
      let saved;
      if (text.length <= CACHE_TEXT_LIMIT) {
        saved = cache.get(text) || [];
        cache.delete(text);
        cache.set(text, saved);
        if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      }
      return plan(text, saved, guessLanguage);
    }

    function stop() {
      if (!active) return;
      const job = active;
      active = null; // cancel() can fire error or end synchronously.
      if (job.current) {
        job.current.onend = job.current.onerror = null;
        try { job.synth.cancel(); } catch { /* Keep navigation usable if speech is unavailable. */ }
      }
      onChange();
    }

    function advance(job) {
      if (active !== job) return;
      try {
        const { value, done } = job.parts.next();
        if (done) {
          active = null;
          onChange();
          return;
        }
        const utterance = new host.SpeechSynthesisUtterance(value.text);
        utterance.lang = value.lang;
        job.current = utterance;
        const finish = failed => {
          if (active !== job || job.current !== utterance) return;
          utterance.onend = utterance.onerror = null;
          job.current = null;
          if (failed) {
            active = null;
            onChange();
            onError();
          } else {
            // Leave the native callback before submitting the next utterance.
            Promise.resolve().then(() => advance(job));
          }
        };
        utterance.onend = () => finish(false);
        utterance.onerror = () => finish(true);
        job.synth.speak(utterance);
      } catch {
        stop();
        onError();
      }
    }

    return {
      get speaking() { return active !== null; },
      start(text) {
        stop();
        active = { synth: host.speechSynthesis, parts: parts(text), current: null };
        onChange();
        advance(active);
      },
      stop,
      clear() { stop(); cache.clear(); },
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createQueue };
  else root.GlanceSpeech = { createQueue };
})(globalThis);
