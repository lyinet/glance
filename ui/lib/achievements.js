'use strict';

window.GlanceAchievements = function ({ $, elem, msg, invoke, show, back }) {
  const get = id => $('#achievement-' + id);
  const categories = {
    streak: () => msg('achievementStreak'),
    mastery: () => msg('achievementMastery'),
    dictation: () => msg('achievementDictation'),
    reading: () => msg('achievementReading'),
  };
  const hints = {
    streak: () => msg('achievementStreakHint', { current: wall.current_streak }),
    mastery: () => msg('achievementMasteryHint'),
    dictation: () => msg('achievementDictationHint'),
    reading: () => msg('achievementReadingHint'),
  };
  const tiers = [() => msg('achievementBronze'), () => msg('achievementSilver'),
    () => msg('achievementGold'), () => msg('achievementPlatinum')];
  const filters = ['all', 'earned', 'locked'];
  const name = ({ kind, level, target }) => msg('achievementName', {
    category: categories[kind](), tier: tiers[level](), target,
  });
  const count = n => Number.isSafeInteger(n) && n >= 0;
  function valid(data) {
    if (!count(data?.current_streak) || !Array.isArray(data.groups) ||
        data.groups.length !== Object.keys(categories).length) return false;
    const seen = new Set();
    for (const group of data.groups) {
      if (!group || !Object.hasOwn(categories, group.kind) || seen.has(group.kind) || !count(group.value) ||
          (group.kind === 'streak' && group.value < data.current_streak) ||
          !Array.isArray(group.badges) || group.badges.length !== tiers.length) return false;
      seen.add(group.kind);
      let previous = 0;
      for (const badge of group.badges) {
        if (!badge || !count(badge.target) || badge.target <= previous || typeof badge.fresh !== 'boolean') return false;
        const earned = badge.unlocked_at !== null;
        if (earned ? !count(badge.unlocked_at) || badge.unlocked_at > 8640000000000
          : badge.fresh || group.value >= badge.target) return false;
        if (badge.progress !== (earned ? badge.target : group.value)) return false;
        previous = badge.target;
      }
    }
    return true;
  }

  let wall, task, requested = false, active = false, returning = false, returnFailed = false;
  let filter = 'all', error = '', news = [], problem = '';
  const pendingKey = 'glance.achievements.pending.v1';
  const pending = new Set();

  function failure(code) {
    return code === 'achievementSaveFailed' ? msg('achievementSaveFailed')
      : code === 'achievementArticleFailed' ? msg('achievementArticleFailed') : msg('achievementLoadFailed');
  }

  function notify() {
    const latest = news.at(-1);
    const text = problem ? failure(problem) : !latest ? '' : news.length === 1
      ? msg('achievementNew', { name: name(latest) })
      : msg('achievementMultiple', { count: news.length, name: name(latest) });
    get('alert').hidden = !text;
    if (get('news').textContent !== text) get('news').textContent = text;
  }

  function tile(kind, badge, level) {
    const { target, progress, unlocked_at } = badge, earned = unlocked_at !== null;
    const card = elem('li', 'achievement-tile tier-' + level + (earned ? ' earned' : ' locked'));
    const seal = elem('span', 'achievement-seal', String(target));
    seal.setAttribute('aria-hidden', 'true');
    const meter = elem('progress');
    meter.max = target;
    meter.value = progress;
    meter.setAttribute('aria-label', name({ kind, level, target }));
    const status = elem('small', 'achievement-state', earned ? msg('achievementEarned') : msg('achievementLocked'));
    card.append(seal, elem('strong', '', tiers[level]()), status, meter,
      elem('span', 'achievement-progress', progress + ' / ' + target));
    if (earned) {
      const day = new Date(unlocked_at * 1000).toISOString().slice(0, 10);
      const time = elem('time', '', day);
      time.dateTime = day;
      card.append(time);
    }
    return card;
  }

  function render() {
    if (!active) return;
    get('refresh').disabled = !!task || returning;
    get('back').disabled = returning;
    get('status').textContent = returnFailed ? msg('sentenceReturnFailed')
      : task ? msg('achievementLoading') : error ? failure(error) : '';
    get('data').hidden = !wall || !!error;
    if (!wall || error) return;
    for (const id of filters) get(id).setAttribute('aria-pressed', String(id === filter));
    let earned = 0, total = 0;
    const sections = [];
    for (const { kind, badges, value } of wall.groups) {
      const list = elem('ul', 'achievement-row');
      badges.forEach((badge, i) => {
        const done = badge.unlocked_at !== null;
        earned += Number(done);
        total++;
        if (filter === 'all' || done === (filter === 'earned')) list.append(tile(kind, badge, i));
      });
      if (!list.children.length) continue;
      const section = elem('section', 'achievement-group');
      const title = elem('h3', '', categories[kind]());
      title.append(elem('span', 'achievement-value', String(value)));
      section.append(title, elem('p', '', hints[kind]()), list);
      sections.push(section);
    }
    get('count').textContent = msg('achievementCount', { earned, total });
    get('groups').replaceChildren(...sections);
    get('empty').hidden = sections.length > 0;
    get('empty').textContent = sections.length ? '' : filter === 'locked' ? msg('achievementComplete') : msg('achievementNone');
  }

  // Keep only unconfirmed fingerprints across a failed write or a restart.
  // Replaying a committed fingerprint is safe even if storage cleanup failed.
  function savePending() {
    try {
      if (pending.size) window.localStorage.setItem(pendingKey, JSON.stringify([...pending]));
      else window.localStorage.removeItem(pendingKey);
    } catch { /* Keep the in-memory set until the native write succeeds. */ }
  }

  // A newer request must not discard a one-time unlock from an earlier
  // committed response. Serialize refreshes and collect newly finished IDs.
  async function drain() {
    while (requested) {
      requested = false;
      const articles = [...pending];
      render();
      try {
        const data = await invoke('achievement_wall', { articles });
        if (!valid(data)) throw 'achievementLoadFailed';
        wall = data;
        error = '';
        if (articles.length) {
          for (const id of articles) pending.delete(id);
          savePending();
        }
        if (problem !== 'achievementArticleFailed') problem = '';
        for (const { kind, badges } of wall.groups) {
          badges.forEach(({ target, fresh }, level) => {
            if (fresh) news.push({ kind, target, level });
          });
        }
      } catch (cause) {
        error = cause === 'achievementSaveFailed' || cause === 'achievementArticleFailed'
          ? cause : 'achievementLoadFailed';
        if (articles.length || error === 'achievementSaveFailed') problem = error;
      }
      notify();
    }
    task = null;
    render();
  }

  function refresh() {
    requested = true;
    task ??= Promise.resolve().then(drain);
    return task;
  }

  async function finish(text) {
    try {
      const bytes = new TextEncoder().encode(text.trim().replace(/\s+/gu, ' '));
      const digest = await window.crypto.subtle.digest('SHA-256', bytes);
      const id = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      pending.add(id);
      savePending();
      problem = '';
    } catch {
      problem = 'achievementArticleFailed';
      notify();
    }
    return refresh();
  }

  function start(finishedText) {
    try {
      const ids = JSON.parse(window.localStorage.getItem(pendingKey));
      if (Array.isArray(ids)) {
        for (const id of ids) if (typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)) pending.add(id);
      }
    } catch { /* The native ledger is authoritative. */ }
    return finishedText ? finish(finishedText) : refresh();
  }

  $('#lex-achievements').onclick = () => {
    show();
    active = true;
    filter = 'all';
    get('back').focus();
    return refresh();
  };
  get('back').onclick = () => back();
  get('refresh').onclick = () => { if (!returning) return refresh(); };
  get('dismiss').onclick = () => { news = []; problem = ''; notify(); };
  for (const id of filters) get(id).onclick = () => { filter = id; render(); };

  return {
    start, finish, refresh,
    leave() { active = returning = returnFailed = false; },
    relabel() { notify(); render(); },
    beginReturn() {
      if (returning) return false;
      returning = true;
      returnFailed = false;
      render();
      return true;
    },
    returnFailed() {
      returning = false;
      returnFailed = true;
      render();
      get('back').focus();
    },
  };
};
