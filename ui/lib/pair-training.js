(function (root) {
  'use strict';
  const groups = root.GlanceMinimalPairs || require('./minimal-pairs.js');
  const key = 'glance.minimalPairs.v1', size = 12, limit = 50;
  const natural = n => Number.isSafeInteger(n) && n >= 0;
  const side = n => n === 0 || n === 1;
  const correct = item => item.pick === item.target;
  const pairOf = item => groups[item.group].pairs[item.pair];
  const valid = q => q && natural(q.group) && q.group < groups.length &&
    natural(q.pair) && q.pair < groups[q.group].pairs.length && side(q.target);

  function fresh() {
    return { stats: groups.map(() => ({ hits: 0, total: 0 })), history: [], count: 0, question: null };
  }

  function restore(data) {
    if (!Array.isArray(data?.stats) || data.stats.length !== groups.length ||
        !data.stats.every(s => natural(s?.hits) && natural(s.total) && s.hits <= s.total) ||
        !Array.isArray(data.history) || !natural(data.count) || data.count > size ||
        data.history.length < data.count || data.history.length > limit ||
        !data.history.every(h => valid(h) && side(h.pick) && typeof h.ipa === 'boolean' &&
          typeof h.queued === 'boolean' && natural(h.at) && h.at <= 8640000000000000) ||
        !(data.question === null ? data.count > 0 : data.count < size && valid(data.question))) {
      throw new Error('Invalid pair progress');
    }
    return data;
  }

  // Give each group a turn, then use the remaining questions for extra practice.
  // One virtual success keeps a single miss from dominating a new profile.
  function draw({ stats, history, count }, random = Math.random) {
    const seen = new Set(history.slice(0, count).map(h => h.group));
    const weights = stats.map(({ hits, total }, i) => {
      if (seen.size < groups.length ? seen.has(i) : history[0].group === i) return 0;
      return 1 + 4 * (total - hits) / (total + 1);
    });
    let ticket = random() * weights.reduce((a, b) => a + b, 0);
    const group = weights.findIndex(w => (ticket -= w) < 0);
    const pair = Math.floor(random() * groups[group].pairs.length);
    return { group, pair, target: Math.floor(random() * 2) };
  }

  function create({ $, elem, msg, locale, speech, entries, invoke, rememberWord, show, back, queue }) {
    const get = name => $('#pairs-' + name);
    const choices = [get(0), get(1)];
    let run;
    const locked = () => !run || run.saving || run.returning;
    const item = () => run.data.question || run.data.history[0];
    const example = term => root.GlanceMessages[term.example][0];

    function save() {
      if (run.unreadable) return;
      try {
        localStorage.setItem(key, JSON.stringify(run.data));
        run.unsaved = false;
      } catch { run.unsaved = true; }
    }

    function records() {
      const { stats, history } = run.data;
      get('stats').replaceChildren(...stats.map(({ hits, total }, i) => {
        const group = groups[i], row = elem('li');
        const [a, b] = group.pairs[0];
        row.append(elem('b', '', group.label), elem('span', '', a.word + ' / ' + b.word),
          elem('strong', '', total ? msg('pairsRate', { hits, total, pct: Math.round(100 * hits / total) }) : '—'));
        return row;
      }));
      const format = new Intl.DateTimeFormat(locale(), { dateStyle: 'short', timeStyle: 'short' });
      get('recent').hidden = !history.length;
      get('history').replaceChildren(...history.map(h => {
        const pair = pairOf(h);
        return elem('li', '', msg('pairsRecord', {
          time: format.format(h.at), mode: h.ipa ? msg('pairsIpa') : msg('pairsAudio'),
          group: groups[h.group].label, target: pair[h.target].word, pick: pair[h.pick].word,
          result: correct(h) ? msg('pairsHit') : msg('pairsMiss'),
        }));
      }));
    }

    function render() {
      const { count, history, question } = run.data;
      const q = item(), pair = pairOf(q), term = pair[q.target];
      const feedback = !question, playing = run.playing, ready = run.ready;
      const hits = history.slice(0, count).filter(correct).length;
      const failed = feedback && !correct(q) && !q.queued && !run.saving;
      get('progress').textContent = msg('pairsProgress', { count, size, hits });
      get('meter').max = size;
      get('meter').value = count;
      get('prompt').textContent = feedback ? groups[q.group].label
        : run.ipa ? msg('pairsRead', { ipa: term.ipa }) : msg('pairsListen');
      get('play').hidden = feedback || run.ipa;
      get('play').disabled = !!locked();
      get('play').textContent = playing ? msg('stop') : msg('causePlay');
      get('mode').hidden = feedback || !root.speechSynthesis || !root.SpeechSynthesisUtterance;
      get('mode').disabled = !!locked();
      get('mode').textContent = run.ipa ? msg('pairsUseAudio') : msg('listeningNoSound');
      for (const [i, button] of choices.entries()) {
        button.disabled = !!locked() || !ready || feedback;
        button.classList.toggle('correct', feedback && i === q.target);
        button.classList.toggle('missed', feedback && i === q.pick && !correct(q));
        button.replaceChildren(elem('kbd', '', String(i + 1)), elem('b', '', pair[i].word));
        if (feedback) button.append(elem('small', '', pair[i].ipa + ' · ' + msg(pair[i].meaning)));
      }
      get('feedback').textContent = feedback ? msg('pairsFeedback', {
        result: correct(q) ? msg('pairsHit') : msg('pairsMiss'), word: term.word,
        sentence: example(term), translation: locale() === 'en' ? '' : ' ' + msg(term.example),
      }) : '';
      get('status').textContent = run.failedBack ? msg('sentenceReturnFailed')
        : run.saving ? msg('quizSaving') : run.changed ? msg('pairsChanged')
        : failed ? msg('quizFailed') : feedback && q.queued ? msg('quizQueued', { words: term.word }) : '';
      get('storage').textContent = run.unsaved || run.unreadable ? msg('shadowUnsaved') : '';
      get('next').hidden = !feedback;
      get('next').textContent = count === size ? msg('collocationAgain') : msg('collocationNext');
      get('retry').hidden = !failed || run.changed;
      get('queue').hidden = !feedback || !history.slice(0, count).some(h => h.queued);
      for (const id of ['back', 'next', 'retry', 'queue']) get(id).disabled = !!locked();
    }

    function stop() {
      run.playing = false;
      if (speech.channel === 'pairs') speech.stop();
    }

    function mode(ipa) {
      stop();
      run.ipa = run.ready = ipa;
      render();
      (ipa ? choices[0] : get('play')).focus();
    }

    function play() {
      if (locked() || !run.data.question || run.ipa || document.hidden) return;
      if (run.playing) return mode(false);
      const owner = run, q = item();
      run.ready = false;
      run.playing = true;
      render();
      root.GlanceListening.playClip(speech, 'pairs', { text: pairOf(q)[q.target].word, rate: 1 }, reason => {
        if (run !== owner || !run.playing) return;
        if (reason === 'failed') return mode(true);
        run.playing = false;
        run.ready = reason === 'ended';
        render();
        if (run.ready) choices[0].focus();
      });
    }

    async function enqueue() {
      const owner = run, h = item(), term = pairOf(h)[h.target], { word } = term;
      run.saving = true;
      run.failedBack = false;
      render();
      try {
        // Use the ungraded schedule command so a listening miss isn't tagged as an article quiz.
        let entry = run.book.get(word);
        if (!entry) {
          const result = await invoke('add_reading_word', { word, definition: msg(term.meaning), sentence: example(term) });
          if (owner !== run) return;
          if (result?.entry?.word !== word || typeof result.added !== 'boolean') throw new Error();
          entry = result.entry;
          run.book.set(word, entry);
          rememberWord(word);
        }
        const { added, due, reviews } = entry;
        if (entry.archived || entry.stage >= 8) run.changed = true;
        else {
          if (![added, due, reviews].every(natural)) throw new Error();
          const saved = await invoke('queue_writing_miss', { marker: { word, added, due, reviews } });
          if (owner !== run) return;
          if (saved?.word !== word || saved.added !== added || saved.reviews !== reviews ||
              !natural(saved.due) || saved.due > due) throw new Error();
          run.book.set(word, { ...entry, due: saved.due });
          h.queued = true;
          save();
        }
      } catch (error) {
        if (owner !== run) return;
        run.changed = error === 'writingChanged';
      }
      run.saving = false;
      render();
      get(get('retry').hidden ? 'next' : 'retry').focus();
    }

    function choose(pick) {
      if (locked() || !run.ready || !run.data.question || !side(pick)) return;
      const data = run.data, h = { ...data.question, pick, at: Date.now(), ipa: run.ipa, queued: false };
      data.question = null;
      data.count++;
      data.history.unshift(h);
      data.history.length = Math.min(limit, data.history.length);
      const stat = data.stats[h.group];
      stat.total++;
      if (correct(h)) stat.hits++;
      run.failedBack = run.ready = false;
      save();
      records();
      if (!correct(h)) return enqueue();
      render();
      get('next').focus();
    }

    $('#lex-pairs').onclick = () => {
      run = { book: new Map(entries().map(entry => [entry.word, entry])), data: fresh(),
        ipa: !root.speechSynthesis || !root.SpeechSynthesisUtterance };
      try {
        const value = localStorage.getItem(key);
        if (value != null) run.data = restore(JSON.parse(value));
      } catch { run.unreadable = true; }
      if (!run.data.count && !run.data.question) {
        run.data.question = draw(run.data);
        save();
      }
      run.ready = run.ipa;
      get('recent').open = false;
      show();
      records();
      render();
      (run.data.question ? run.ipa ? choices[0] : get('play') : get('next')).focus();
    };
    get('play').onclick = play;
    get('mode').onclick = () => { if (!locked() && run.data.question) mode(!run.ipa); };
    choices.forEach((button, i) => { button.onclick = () => choose(i); });
    get('next').onclick = () => {
      if (locked() || run.data.question) return;
      if (run.data.count === size) run.data.count = 0;
      run.data.question = draw(run.data);
      run.ready = run.ipa;
      run.changed = run.failedBack = false;
      save();
      render();
      (run.ipa ? choices[0] : get('play')).focus();
    };
    get('retry').onclick = () => { if (!locked() && !get('retry').hidden) return enqueue(); };
    get('back').onclick = () => back();
    get('queue').onclick = () => { if (!locked() && !get('queue').hidden) return queue(); };
    function pause() {
      if (run?.playing) { stop(); render(); }
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    root.addEventListener('pagehide', pause);
    return {
      choose,
      beginReturn() {
        if (locked()) return false;
        run.returning = true;
        stop();
        render();
        return true;
      },
      returnFailed() { run.returning = false; run.failedBack = true; render(); },
      relabel() { records(); render(); },
      leave() { stop(); run = null; get('history').replaceChildren(); },
    };
  }

  const api = { create, draw, fresh, restore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlancePairTraining = api;
})(globalThis);
