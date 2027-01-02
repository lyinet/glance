// English paragraphs are timed in every locale. Translations unlock after the quiz.
(function (root) {
  'use strict';
  const verdicts = ['timedTrue', 'timedFalse'];
  const passages = [
    {
      id: 'bus', level: 'A2', seconds: 50, goal: 100, title: 'timedBusTitle',
      parts: ['timedBusP1', 'timedBusP2', 'timedBusP3'],
      questions: [
        { prompt: 'timedBusQ1', options: ['timedBusQ1A', 'timedBusQ1B', 'timedBusQ1C'], answer: 1 },
        { prompt: 'timedBusQ2', options: ['timedBusQ2A', 'timedBusQ2B', 'timedBusQ2C'], answer: 2 },
        { prompt: 'timedBusQ3', options: verdicts, answer: 0 },
      ],
      terms: [
        { word: 'loaf', meaning: 'timedBusWord1' },
        { word: 'queue', meaning: 'timedBusWord2' },
        { word: 'shared', meaning: 'timedBusWord3' },
      ],
    },
    {
      id: 'garden', level: 'A2', seconds: 50, goal: 100, title: 'timedGardenTitle',
      parts: ['timedGardenP1', 'timedGardenP2', 'timedGardenP3'],
      questions: [
        { prompt: 'timedGardenQ1', options: ['timedGardenQ1A', 'timedGardenQ1B', 'timedGardenQ1C'], answer: 2 },
        { prompt: 'timedGardenQ2', options: ['timedGardenQ2A', 'timedGardenQ2B', 'timedGardenQ2C'], answer: 0 },
        { prompt: 'timedGardenQ3', options: verdicts, answer: 1 },
      ],
      terms: [
        { word: 'seeds', meaning: 'timedGardenWord1' },
        { word: 'soil', meaning: 'timedGardenWord2' },
        { word: 'invited', meaning: 'timedGardenWord3' },
      ],
    },
    {
      id: 'tools', level: 'B1', seconds: 55, goal: 150, title: 'timedToolsTitle',
      parts: ['timedToolsP1', 'timedToolsP2', 'timedToolsP3'],
      questions: [
        { prompt: 'timedToolsQ1', options: ['timedToolsQ1A', 'timedToolsQ1B', 'timedToolsQ1C'], answer: 0 },
        { prompt: 'timedToolsQ2', options: ['timedToolsQ2A', 'timedToolsQ2B', 'timedToolsQ2C'], answer: 1 },
        { prompt: 'timedToolsQ3', options: verdicts, answer: 0 },
      ],
      terms: [
        { word: 'drill', meaning: 'timedToolsWord1' },
        { word: 'basement', meaning: 'timedToolsWord2' },
        { word: 'repair', meaning: 'timedToolsWord3' },
      ],
    },
    {
      id: 'market', level: 'B1', seconds: 55, goal: 150, title: 'timedMarketTitle',
      parts: ['timedMarketP1', 'timedMarketP2', 'timedMarketP3'],
      questions: [
        { prompt: 'timedMarketQ1', options: ['timedMarketQ1A', 'timedMarketQ1B', 'timedMarketQ1C'], answer: 1 },
        { prompt: 'timedMarketQ2', options: ['timedMarketQ2A', 'timedMarketQ2B', 'timedMarketQ2C'], answer: 0 },
        { prompt: 'timedMarketQ3', options: verdicts, answer: 1 },
      ],
      terms: [
        { word: 'crowded', meaning: 'timedMarketWord1' },
        { word: 'dimmed', meaning: 'timedMarketWord2' },
        { word: 'offer', meaning: 'timedMarketWord3' },
      ],
    },
    {
      id: 'shade', level: 'B2', seconds: 60, goal: 200, title: 'timedShadeTitle',
      parts: ['timedShadeP1', 'timedShadeP2', 'timedShadeP3'],
      questions: [
        { prompt: 'timedShadeQ1', options: ['timedShadeQ1A', 'timedShadeQ1B', 'timedShadeQ1C'], answer: 2 },
        { prompt: 'timedShadeQ2', options: ['timedShadeQ2A', 'timedShadeQ2B', 'timedShadeQ2C'], answer: 1 },
        { prompt: 'timedShadeQ3', options: verdicts, answer: 1 },
      ],
      terms: [
        { word: 'foliage', meaning: 'timedShadeWord1' },
        { word: 'alternated', meaning: 'timedShadeWord2' },
        { word: 'prolonged', meaning: 'timedShadeWord3' },
      ],
    },
    {
      id: 'archive', level: 'B2', seconds: 60, goal: 200, title: 'timedArchiveTitle',
      parts: ['timedArchiveP1', 'timedArchiveP2', 'timedArchiveP3'],
      questions: [
        { prompt: 'timedArchiveQ1', options: ['timedArchiveQ1A', 'timedArchiveQ1B', 'timedArchiveQ1C'], answer: 0 },
        { prompt: 'timedArchiveQ2', options: ['timedArchiveQ2A', 'timedArchiveQ2B', 'timedArchiveQ2C'], answer: 2 },
        { prompt: 'timedArchiveQ3', options: verdicts, answer: 0 },
      ],
      terms: [
        { word: 'curator', meaning: 'timedArchiveWord1' },
        { word: 'contradicted', meaning: 'timedArchiveWord2' },
        { word: 'evidence', meaning: 'timedArchiveWord3' },
      ],
    },
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = passages;
  else root.GlanceTimedPassages = passages;
})(globalThis);
