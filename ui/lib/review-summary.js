// Pure review-session accounting shared by the UI and synthetic Node tests.
(function (root) {
  'use strict';

  function buildReviewSummary({ answers, complete, startedAt = 0, endedAt = 0, previous = null } = {}) {
    if (!complete || !Array.isArray(answers) || answers.length === 0) return null;
    const questions = answers.length;
    const grades = { again: 0, hard: 0, good: 0, easy: 0 };
    let completed = 0, correct = 0, bestStreak = 0, streak = 0, stubbornConquered = 0;
    for (const answer of answers) {
      if (!answer?.skipped && Object.hasOwn(grades, answer?.grade)) {
        grades[answer.grade]++;
        completed++;
      }
      const ok = answer?.correct === true;
      if (ok) {
        correct++;
        streak++;
        bestStreak = Math.max(bestStreak, streak);
        if (answer?.stubborn === true) stubbornConquered++;
      } else streak = 0;
    }
    const correctPercent = Math.round(correct * 100 / questions);
    const durationMs = Number.isFinite(startedAt) && Number.isFinite(endedAt)
      ? Math.max(0, Math.round(endedAt - startedAt)) : 0;
    const summary = { questions, completed, grades, correct, correctPercent, durationMs, bestStreak, stubbornConquered };
    if (previous) summary.previous = previous;
    if (previous) summary.delta = {
      questions: questions - previous.questions,
      correctPercent: correctPercent - previous.correctPercent,
      durationMs: durationMs - previous.durationMs,
      bestStreak: bestStreak - previous.bestStreak,
      stubbornConquered: stubbornConquered - previous.stubbornConquered,
    };
    return summary;
  }

  function markdown(summary, labels) {
    if (!summary) return '';
    const lines = [
      '# ' + labels.title,
      '',
      '- ' + labels.questions + ': ' + summary.questions,
      '- ' + labels.correctRate + ': ' + summary.correctPercent + '%',
      '- ' + labels.duration + ': ' + labels.durationValue,
      '- ' + labels.bestStreak + ': ' + summary.bestStreak,
      '- ' + labels.stubbornConquered + ': ' + summary.stubbornConquered,
    ];
    if (labels.completed) {
      lines.push('- ' + labels.completed + ': ' + summary.completed);
      for (const [grade, count] of Object.entries(summary.grades)) {
        lines.push('- ' + labels[grade] + ': ' + count);
      }
    }
    if (summary.delta) {
      lines.push('', '## ' + labels.compare, ...labels.compareItems.map(item => '- ' + item));
    }
    return lines.join('\n');
  }

  const api = { buildReviewSummary, markdown };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GlanceReviewSummary = api;
})(globalThis);
