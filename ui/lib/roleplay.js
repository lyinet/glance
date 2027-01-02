(function (root) {
  'use strict';
  const scenes = root.GlanceRoleScenes || require('./roleplay-scenes.js');
  const messages = root.GlanceMessages || require('./messages.js');
  const { match } = root.GlanceWritingChecks || require('./writing-checks.js');
  const english = key => messages[key][0];
  const storageKey = 'glance.roleplay.v1';
  const following = (scene, index) => scene.turns[index + 1]?.prompts || scene.endings;

  // A typed reply may mention both paths or neither. Keep the conversation
  // moving with a neutral prompt instead of assigning an arbitrary intent.
  function respond(scene, index, input) {
    const turn = scene.turns[index];
    if (!turn) return null;
    const choice = Number.isInteger(input) ? turn.choices[input] : null;
    const text = choice ? english(choice.line) : typeof input === 'string' ? input.trim() : '';
    if (!/[a-z]/i.test(text) || text.length > 220) return null;
    const directions = choice ? [choice] : turn.choices.filter(option => option.cues.some(cue => match(text, cue)));
    const branch = directions.length === 1 ? turn.choices.indexOf(directions[0]) + 1 : 0;
    const hits = scene.turns.filter(turn => match(text, turn.word)).map(turn => turn.word);
    return { text, line: choice?.line, next: following(scene, index)[branch], hits };
  }

  // A scene has at most one saved run. Rebuild suggested replies from the
  // script. For free text only the route and matching goal words survive.
  function snapshot(scene, replies) {
    return replies.map((reply, index) => reply.line
      ? scene.turns[index].choices.findIndex(choice => choice.line === reply.line)
      : { branch: following(scene, index).indexOf(reply.next), hits: reply.hits });
  }

  function restore(scene, rows) {
    if (!Array.isArray(rows) || rows.length > scene.turns.length) throw new Error();
    const words = new Set(scene.turns.map(turn => turn.word));
    return rows.map((row, index) => {
      if (Number.isInteger(row) && scene.turns[index].choices[row]) return respond(scene, index, row);
      if (!Number.isInteger(row?.branch) || !following(scene, index)[row.branch] ||
          !Array.isArray(row.hits) || row.hits.length > words.size ||
          !row.hits.every(word => words.has(word))) throw new Error();
      return { next: following(scene, index)[row.branch], hits: row.hits };
    });
  }

  function report(scene, replies) {
    const used = [], missing = [];
    for (const { word } of scene.turns) {
      (replies.some(reply => reply.hits.includes(word)) ? used : missing).push(word);
    }
    const chosen = replies.filter(reply => reply.line).length;
    return { used, missing, chosen, typed: replies.length - chosen,
      percent: Math.round(100 * used.length / scene.turns.length) };
  }

  function create({ $, elem, msg, locale, entries, invoke, rememberWord, show, back }) {
    const get = name => $('#role-' + name);
    const input = get('input');
    let run, known, progress, unreadable, unsaved;
    const busy = () => !run || !!run.returning || !!run.saving;
    const finished = () => run?.scene && run.replies.length === run.scene.turns.length;
    const fresh = () => run.scene.turns.filter(turn => !known.has(turn.word));

    function loadProgress() {
      progress = new Map();
      unreadable = unsaved = false;
      try {
        const data = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
        for (const scene of scenes) {
          if (!Object.hasOwn(data, scene.id)) continue;
          try {
            // Do not carry arbitrary stored fields forward into future writes.
            progress.set(scene.id, snapshot(scene, restore(scene, data[scene.id])));
          } catch { unreadable = true; }
        }
      } catch { unreadable = true; }
    }

    function persist() {
      progress.set(run.scene.id, snapshot(run.scene, run.replies));
      if (unreadable) return;
      try {
        localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(progress)));
        unsaved = false;
      } catch { unsaved = true; }
    }

    function renderMenu() {
      for (const scene of scenes) {
        const button = get(scene.id), rows = progress.get(scene.id);
        button.textContent = msg(scene.title);
        button.className = '';
        button.disabled = busy();
        if (!rows?.length) continue;
        const total = scene.turns.length, complete = rows.length === total;
        const label = complete
          ? msg('roleFinished', { used: report(scene, restore(scene, rows)).used.length, total })
          : msg('roleResume', { done: rows.length, total });
        button.className = complete ? 'role-complete' : 'role-progress';
        button.append(elem('small', '', label));
      }
    }

    function line(key) {
      const phrase = elem('span', 'role-phrase', english(key));
      phrase.setAttribute('lang', 'en');
      if (locale() === 'en') return phrase;
      const pair = elem('span', 'role-pair');
      pair.append(phrase, elem('small', '', msg(key)));
      return pair;
    }

    function renderLog() {
      const log = [];
      let prompt = run.scene.turns[0].prompts[0];
      for (const reply of run.replies) {
        const entry = elem('li');
        entry.append(elem('strong', '', msg('rolePartner')), line(prompt),
          elem('strong', '', msg('roleYou')), reply.line ? line(reply.line) : elem('span', '', reply.text ?? msg('roleWritten')));
        log.push(entry);
        prompt = reply.next;
      }
      get('log').replaceChildren(...log);
      get('transcript').hidden = !log.length;
      get('prompt').replaceChildren(line(prompt));
    }

    function renderResults(score) {
      const owner = run;
      const done = run.replies.length, total = run.scene.turns.length;
      get('completion').textContent = msg('roleCompletion', {
        done, total, percent: Math.round(100 * done / total), used: score.used.length, goals: total,
      });
      get('score').textContent = msg('roleScore', score);
      get('tip').textContent = score.missing.length
        ? msg('rolePractice', { words: score.missing.join(', ') }) : msg('roleComplete');
      const words = run.scene.turns.map(turn => {
        const row = elem('li'), { word } = turn;
        row.append(elem('strong', '', word), elem('span', '', msg(turn.meaning)), line(turn.choices[0].line));
        if (known.has(word)) {
          row.append(elem('small', 'role-known', run.added.has(word) ? msg('readerAdded') : msg('roleKnown')));
        } else {
          const add = elem('button', 'ghost', msg('guideAddWord', { word }));
          add.disabled = busy();
          add.onclick = () => { if (owner === run) return save([turn]); };
          row.append(add);
        }
        return row;
      });
      get('words').replaceChildren(...words);
      const count = fresh().length;
      get('all').hidden = !count;
      get('all').disabled = busy();
      get('all').textContent = msg('roleAddAll', { count });
      get('again').disabled = busy();
    }

    function renderStatus() {
      const { saving, failed, added, scene } = run;
      get('storage').textContent = unreadable ? msg('roleReadFailed') : unsaved ? msg('roleUnsaved') : '';
      get('status').textContent = run.failedBack ? msg('sentenceReturnFailed')
        : saving ? msg('articleSaving', saving)
        : failed.length ? msg('roleFailed', { words: failed.join(', ') })
        : run.saved ? msg('roleSaved', { added: added.size, known: scene.turns.length - fresh().length - added.size }) : '';
    }

    function render() {
      const { scene, replies } = run;
      get('back').disabled = get('pick').disabled = busy();
      get('pick').hidden = get('session').hidden = !scene;
      get('menu').hidden = !!scene;
      renderStatus();
      if (!scene) return renderMenu();
      const score = report(scene, replies), total = scene.turns.length;
      get('scene').textContent = msg(scene.title);
      get('coverage').textContent = msg('roleCoverage', { used: score.used.length, total });
      get('targets').replaceChildren(...scene.turns.map(({ word, meaning }) => {
        const used = score.used.includes(word);
        return elem('li', used ? 'used' : '', (used ? '✓ ' : '') + word + ' · ' + msg(meaning));
      }));
      renderLog();
      get('turn').textContent = finished() ? msg('roleSummary') : msg('roleTurn', { n: replies.length + 1, total });
      get('compose').hidden = finished();
      get('result').hidden = !finished();
      if (finished()) return renderResults(score);
      const index = replies.length, owner = run;
      const target = scene.turns[index].word;
      const word = score.missing.includes(target) ? target : score.missing[0];
      get('hint').textContent = word ? msg('roleHint', { word }) : msg('roleComplete');
      get('restart').hidden = !index;
      get('restart').disabled = busy();
      get('choices').replaceChildren(...scene.turns[index].choices.map(({ line: key }, i) => {
        const button = elem('button');
        button.append(line(key));
        button.disabled = busy();
        button.onclick = () => { if (run === owner && run.replies.length === index) submit(i); };
        return button;
      }));
      input.disabled = get('submit').disabled = busy();
      get('invalid').textContent = run.invalid ? msg('roleInvalid') : '';
    }

    function submit(value) {
      if (busy() || !run.scene || finished()) return;
      const answer = respond(run.scene, run.replies.length, value);
      if (!answer) {
        run.invalid = true;
        get('invalid').textContent = msg('roleInvalid');
        input.focus();
        return;
      }
      run.invalid = run.failedBack = false;
      run.replies.push(answer);
      persist();
      input.value = '';
      render();
      get('prompt').focus();
    }

    async function save(turns) {
      if (busy() || !finished()) return;
      const pending = turns.filter(turn => !known.has(turn.word));
      if (!pending.length) return;
      const owner = run;
      run.failed = [];
      run.failedBack = false;
      for (const [index, turn] of pending.entries()) {
        const { word } = turn;
        run.saving = { word, index: index + 1, total: pending.length };
        render();
        try {
          // Always use the authored example, even if the learner typed the word.
          const result = await invoke('add_reading_word', {
            word, definition: msg(turn.meaning), sentence: english(turn.choices[0].line),
          });
          if (result?.entry?.word !== word || typeof result.added !== 'boolean') throw new Error();
          rememberWord(word);
          if (run !== owner) return;
          known.add(word);
          if (result.added) run.added.add(word);
          run.saved = true;
        } catch {
          if (run !== owner) return;
          run.failed.push(word);
        }
      }
      run.saving = null;
      render();
      get(fresh().length ? 'all' : 'again').focus();
    }

    function reset(scene, restart = false) {
      const replies = scene && !restart ? restore(scene, progress.get(scene.id) || []) : [];
      run = { scene, replies, failed: [], added: new Set() };
      if (restart) persist();
      input.value = '';
      get('transcript').open = false;
      for (const id of ['log', 'choices', 'words', 'prompt', 'targets']) get(id).replaceChildren();
      render();
      get(scene ? 'prompt' : scenes[0].id).focus();
    }

    $('#lex-role').onclick = () => {
      loadProgress();
      known = new Set(entries().map(entry => entry.word.toLowerCase()));
      show();
      reset(null);
    };
    for (const scene of scenes) get(scene.id).onclick = () => { if (!busy() && !run.scene) reset(scene); };
    get('pick').onclick = () => { if (!busy()) reset(null); };
    get('again').onclick = () => { if (!busy() && finished()) reset(run.scene, true); };
    get('restart').onclick = () => { if (!busy() && run.scene && !finished()) reset(run.scene, true); };
    get('all').onclick = () => { if (!busy() && finished()) return save(fresh()); };
    get('back').onclick = () => back();
    get('submit').onclick = () => submit(input.value);
    input.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat) submit(input.value);
    };
    input.oninput = () => {
      if (run) run.invalid = false;
      get('invalid').textContent = '';
    };

    return {
      beginReturn() {
        if (busy()) return false;
        run.returning = true;
        render();
        return true;
      },
      returnFailed() { run.returning = false; run.failedBack = true; render(); },
      relabel: render,
      leave() {
        run = known = progress = null;
        input.value = '';
        for (const id of ['log', 'choices', 'words', 'prompt', 'targets']) get(id).replaceChildren();
      },
    };
  }

  const api = { respond, report, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceRoleplay = api;
})(globalThis);
