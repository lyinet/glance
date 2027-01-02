(function (root) {
  'use strict';

  const key = 'glance.shadowing.v1', roundSize = 12, historySize = 50;
  const rates = { slow: 0.75, normal: 1, fast: 1.25 };
  const grades = ['smooth', 'stumble', 'behind'];
  const natural = n => Number.isSafeInteger(n) && n >= 0;
  const hard = item => item.rating === 'stumble' || item.rating === 'behind';
  // Isolate each Han or kana beat before matching words. Otherwise the
  // Unicode letters in 出口 become part of the preceding code in B2出口.
  function beats(text) {
    const parts = text.split(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]\p{M}*)/u);
    return parts.flatMap(part => part.match(/[\p{L}\p{N}][\p{M}\p{L}\p{N}'’-]*|[^\p{L}\p{N}]+/gu) || []);
  }
  const spoken = token => /[\p{L}\p{N}]/u.test(token);

  function segments(source) {
    if (typeof source !== 'string' || source.length > 1000) return [];
    const result = [];
    const lines = source.replace(/([.!?,]["'”’)]?)(?=\s)|[。！？；，、;]+[」』”’）]*/gu, '$&\n');
    for (const clause of lines.split(/[\r\n\u2028\u2029]+/u)) {
      let part = '', words = 0;
      for (const token of beats(clause)) {
        if (spoken(token) && words === 12) {
          result.push(part.trim());
          part = '';
          words = 0;
        }
        part += token;
        if (spoken(token)) words++;
      }
      if (words) result.push(part.trim());
    }
    return result;
  }

  // Save references only. A new Wordbook snapshot supplies both the actual
  // sentences and the current review markers, including after a review.
  function sourceFor(entry, ts) {
    if (!entry || entry.archived || entry.stage >= 8 || !Array.isArray(entry.sightings)) return [];
    const { word, added, due, reviews } = entry;
    if (typeof word !== 'string' || !word.trim() || ![added, due, reviews].every(natural)) return [];
    for (const sight of entry.sightings.slice().reverse()) {
      if (!sight || (ts !== undefined && ts !== (sight.ts ?? 0))) continue;
      const parts = segments(sight.sentence);
      if (parts.length) return parts.map((text, part) => ({
        text, marker: { word, added, due, reviews }, ref: { word, added, ts: sight.ts ?? 0, part },
      }));
    }
    return [];
  }

  function create({ $, elem, msg, entries, locale, speech, invoke, show, back, queue }) {
    const get = name => $('#shadow-' + name);
    let run, timer;
    const current = () => run?.plan[run.index];
    const locked = () => !run || run.returning || run.saving;
    const playing = () => run?.phase === 'playing';

    function newPlan(after) {
      const book = entries(), plan = [];
      const start = after ? book.findIndex(e => e.word === after.word) + 1 : 0;
      if (start) plan.push(...sourceFor(book[start - 1], after.ts).slice(after.part + 1, after.part + 1 + roundSize));
      const count = plan.length ? book.length - 1 : book.length;
      for (let i = 0; i < count && plan.length < roundSize; i++) {
        const parts = sourceFor(book[(start + i) % book.length]);
        plan.push(...parts.slice(0, roundSize - plan.length));
      }
      return plan;
    }

    function load() {
      run = { plan: [], index: 0, history: [], speed: 'normal', phase: 'idle',
        textMode: !root.speechSynthesis || !root.SpeechSynthesisUtterance };
      try {
        const data = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (data) {
          if (!Array.isArray(data.plan) || !Array.isArray(data.history)) throw new Error();
          const book = new Map(entries().map(entry => [entry.word, entry]));
          if (Object.hasOwn(rates, data.speed)) run.speed = data.speed;
          for (const ref of data.plan.slice(0, roundSize)) {
            const entry = book.get(ref?.word);
            if (!entry || entry.added !== ref.added || !natural(ref.part) || !natural(ref.ts)) continue;
            const item = sourceFor(entry, ref.ts)[ref.part];
            if (!item) continue;
            if (run.index === run.plan.length && grades.includes(ref.rating)) {
              item.rating = ref.rating;
              run.index++;
            }
            run.plan.push(item);
          }
          run.history = data.history.filter(h => h && book.has(h.word) && book.get(h.word).added === h.added &&
            grades.includes(h.rating) && Object.hasOwn(rates, h.speed) && natural(h.part) &&
            natural(h.at) && h.at <= 8640000000000000).slice(0, historySize);
        }
      } catch { run.unreadable = true; }
      if (!run.plan.length) run.plan = newPlan();
    }

    function save() {
      if (run.unreadable) return;
      const plan = run.plan.map(({ ref, rating }) => ({ ...ref, rating }));
      try {
        localStorage.setItem(key, JSON.stringify({ plan, speed: run.speed, history: run.history }));
        run.unsaved = false;
      } catch { run.unsaved = true; }
    }

    function history() {
      const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
      const labels = { smooth: msg('shadowSmooth'), stumble: msg('shadowStumble'), behind: msg('shadowBehind') };
      get('history').replaceChildren(...run.history.map(row => elem('li', '', [
        format.format(row.at), row.word, msg('shadowPart', { n: row.part + 1 }),
        rates[row.speed] + '×', labels[row.rating],
      ].join(' · '))));
      get('recent').hidden = !run.history.length;
    }

    function render() {
      const item = current(), total = run.plan.length, difficult = run.plan.filter(hard);
      const blocked = locked() || !!run.pending;
      get('back').disabled = locked();
      get('progress').textContent = !total ? msg('shadowEmpty') : item
        ? msg('shadowProgress', { current: run.index + 1, total, hard: difficult.length })
        : msg('shadowDone', { smooth: total - difficult.length, hard: difficult.length, total });
      get('meter').hidden = !total;
      get('meter').max = total || 1;
      get('meter').value = run.index;
      get('card').hidden = !item;
      get('again').hidden = !total || !!item;
      get('difficult').hidden = !!item || !difficult.length;
      get('queue').hidden = !difficult.length;
      get('again').disabled = get('difficult').disabled = get('queue').disabled = blocked;
      get('retry').hidden = !run.pending || run.saving || run.changed;
      get('retry').disabled = locked();
      get('storage').textContent = run.unreadable ? msg('guessReadFailed') : run.unsaved ? msg('shadowUnsaved') : '';
      get('status').textContent = run.failedBack ? msg('sentenceReturnFailed') : run.saving ? msg('quizSaving')
        : run.changed ? msg('guessChanged') : run.pending ? msg('quizFailed')
        : run.queued ? msg('quizQueued', { words: run.queued }) : '';
      if (!item) return;
      get('word').textContent = item.ref.word;
      if (!playing() || !run.textMode) get('line').textContent = item.text;
      for (const id of Object.keys(rates)) {
        get(id).setAttribute('aria-pressed', String(id === run.speed));
        get(id).disabled = blocked || playing();
      }
      get('mode').textContent = run.textMode ? msg('shadowPace') : '';
      get('text').hidden = run.textMode;
      get('play').disabled = get('text').disabled = blocked;
      get('play').textContent = playing() ? msg('stop') : run.phase === 'ready' ? msg('shadowReplay') : msg('shadowPlay');
      for (const id of grades) get(id).disabled = blocked || run.phase !== 'ready';
    }

    function stop() {
      clearTimeout(timer);
      run.phase = 'idle';
      if (speech.channel === 'shadow') speech.stop();
    }

    function finish(reason) {
      if (!playing()) return;
      if (reason === 'failed') return pace();
      run.phase = reason === 'ended' ? 'ready' : 'idle';
      render();
      if (!document.hidden && !locked()) get(run.phase === 'ready' ? 'smooth' : 'play').focus();
    }

    function pace() {
      stop();
      run.textMode = true;
      run.phase = 'playing';
      render();
      const line = get('line'), tokens = beats(current().text);
      const nodes = tokens.map(token => elem('span', '', token));
      line.replaceChildren(...nodes);
      const owner = run;
      let i = 0;
      function tick() {
        if (owner !== run || !playing()) return;
        while (i < nodes.length && !spoken(tokens[i])) i++;
        if (i === nodes.length) return finish('ended');
        nodes[i++].className = 'read';
        timer = setTimeout(tick, Math.round(400 / rates[run.speed]));
      }
      tick();
      get('play').focus();
    }

    function play() {
      if (locked() || run.pending || !current() || document.hidden) return;
      if (playing()) { stop(); return render(); }
      if (run.textMode) return pace();
      run.phase = 'playing';
      render();
      root.GlanceListening.playClip(speech, 'shadow', { text: current().text, rate: rates[run.speed] }, finish);
    }

    async function rate(rating) {
      if (locked() || run.phase !== 'ready' || !current() || run.changed) return;
      const owner = run, item = current(), { marker } = item;
      run.failedBack = false;
      run.queued = '';
      if (rating !== 'smooth') {
        run.saving = true;
        run.pending = rating;
        render();
        try {
          const saved = await invoke('queue_writing_miss', { marker });
          if (owner !== run) return;
          if (saved?.word !== marker.word || saved.added !== marker.added || saved.reviews !== marker.reviews ||
              !natural(saved.due) || saved.due > marker.due) throw new Error();
          run.queued = marker.word;
        } catch (error) {
          if (owner !== run) return;
          run.saving = false;
          run.changed = error === 'writingChanged';
          render();
          get(run.changed ? 'back' : 'retry').focus();
          return;
        }
        run.pending = null;
        run.saving = false;
      }
      item.rating = rating;
      run.history.unshift({ ...item.ref, speed: run.speed, rating, at: Date.now() });
      run.history.length = Math.min(historySize, run.history.length);
      run.index++;
      run.phase = 'idle';
      save();
      history();
      render();
      get(current() ? 'play' : 'progress').focus();
    }

    function restart(difficult) {
      if (locked() || current() || !run.plan.length) return;
      run.plan = difficult ? run.plan.filter(hard).map(({ ref, text, marker }) => ({ ref, text, marker }))
        : newPlan(run.plan.at(-1).ref);
      run.index = 0;
      run.queued = '';
      save();
      render();
      get('play').focus();
    }

    $('#lex-shadow').onclick = () => {
      load();
      get('recent').open = false;
      show();
      history();
      render();
      get(current() ? 'play' : 'progress').focus();
    };
    get('play').onclick = play;
    get('text').onclick = () => { if (!locked() && !run.pending && current() && !run.textMode) pace(); };
    for (const id of Object.keys(rates)) get(id).onclick = () => {
      if (locked() || get(id).disabled || run.speed === id) return;
      run.phase = 'idle';
      run.speed = id;
      save();
      render();
    };
    for (const id of grades) get(id).onclick = () => { if (!get(id).disabled) return rate(id); };
    get('retry').onclick = () => { if (run?.pending) return rate(run.pending); };
    get('back').onclick = () => back();
    get('again').onclick = () => restart(false);
    get('difficult').onclick = () => { if (!get('difficult').hidden) restart(true); };
    get('queue').onclick = () => { if (!locked() && !run.pending && run.plan.some(hard)) return queue(); };
    function pause() {
      if (playing()) { stop(); render(); }
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    root.addEventListener('pagehide', pause);

    return {
      beginReturn() {
        if (locked()) return false;
        run.returning = true;
        if (playing()) stop();
        render();
        return true;
      },
      returnFailed() { run.returning = false; run.failedBack = true; render(); },
      relabel() { history(); render(); },
      leave() {
        stop();
        run = null;
        get('history').replaceChildren();
        for (const id of ['line', 'word', 'status']) get(id).textContent = '';
      },
    };
  }

  const api = { segments, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceShadowing = api;
})(globalThis);
