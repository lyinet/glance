// Illustrative frequency ranks, not corpus counts. Group by part of speech
// so a verb can't be picked just because the other three options are nouns.
(function (root) {
  'use strict';
  const bands = [
    { end: 1000, groups: [
      [
        ['house', 'a building people live in', '住宅', '住宅'],
        ['water', 'the liquid we drink to stay alive', '水', '水'],
        ['hand', 'the part of the body with fingers', '手', '手'],
        ['road', 'a route for vehicles', '道路', '道路'],
        ['book', 'a set of pages bound together', '书', '書'],
      ], [
        ['eat', 'to take in food', '吃', '吃'],
        ['open', 'to move a door so people can enter', '打开', '打開'],
        ['sleep', 'to rest with your eyes closed at night', '睡觉', '睡覺'],
        ['buy', 'to get something by paying for it', '购买', '購買'],
        ['ask', 'to put a question to someone', '询问', '詢問'],
      ], [
        ['big', 'large in size', '大的', '大的'],
        ['old', 'having lived for many years', '年老的', '年老的'],
        ['happy', 'feeling joy', '快乐的', '快樂的'],
        ['hot', 'high in temperature', '热的', '熱的'],
        ['early', 'before the usual time', '早的', '早的'],
      ],
    ] },
    { end: 2000, groups: [
      [
        ['bridge', 'a structure for crossing a river or gap', '桥梁', '橋梁'],
        ['price', 'the amount of money something costs', '价格', '價格'],
        ['forest', 'a large area covered with trees', '森林', '森林'],
        ['mistake', 'something done incorrectly', '错误', '錯誤'],
        ['corner', 'a point where two edges meet', '角落', '角落'],
      ], [
        ['borrow', 'to take something and later give it back', '借入', '借入'],
        ['choose', 'to pick from several possibilities', '选择', '選擇'],
        ['protect', 'to keep safe from harm', '保护', '保護'],
        ['improve', 'to make better', '改善', '改善'],
        ['invite', 'to ask someone to come along', '邀请', '邀請'],
      ], [
        ['quiet', 'making very little noise', '安静的', '安靜的'],
        ['polite', 'showing good manners', '有礼貌的', '有禮貌的'],
        ['empty', 'containing nothing', '空的', '空的'],
        ['bright', 'giving off a lot of light', '明亮的', '明亮的'],
        ['cheap', 'costing little money', '便宜的', '便宜的'],
      ],
    ] },
    { end: 3000, groups: [
      [
        ['evidence', 'facts that support a claim', '证据', '證據'],
        ['journey', 'a trip from one place to another', '旅程', '旅程'],
        ['reward', 'something given for a good deed', '奖赏', '獎賞'],
        ['surface', 'the outer layer of something', '表面', '表面'],
        ['effort', 'energy spent trying to do something', '努力', '努力'],
      ], [
        ['avoid', 'to stay away from', '避开', '避開'],
        ['replace', 'to put something else in the same position', '替换', '替換'],
        ['compare', 'to look for similarities and differences', '比较', '比較'],
        ['refuse', 'to say no to a request', '拒绝', '拒絕'],
        ['reduce', 'to make smaller in amount', '减少', '減少'],
      ], [
        ['ancient', 'from a very distant time in the past', '古代的', '古代的'],
        ['narrow', 'small in width', '狭窄的', '狹窄的'],
        ['local', 'belonging to the nearby area', '当地的', '當地的'],
        ['ordinary', 'usual and unremarkable', '普通的', '普通的'],
        ['private', 'intended only for a particular person or group', '私人的', '私人的'],
      ],
    ] },
    { end: 5000, groups: [
      [
        ['barrier', 'an obstacle that blocks progress', '障碍', '障礙'],
        ['harvest', 'the gathering of ripe crops', '收割', '收割'],
        ['remedy', 'a treatment for an illness', '疗法', '療法'],
        ['insight', 'a clear understanding of a complex issue', '洞察力', '洞察力'],
        ['shortage', 'a lack of something needed', '短缺', '短缺'],
      ], [
        ['retain', 'to keep in one’s possession', '保留', '保留'],
        ['expand', 'to increase in size or scope', '扩展', '擴展'],
        ['predict', 'to say what will happen in advance', '预测', '預測'],
        ['hesitate', 'to pause because of uncertainty', '犹豫', '猶豫'],
        ['convey', 'to communicate an idea or feeling', '传达', '傳達'],
      ], [
        ['fragile', 'easily broken', '易碎的', '易碎的'],
        ['accurate', 'correct in all details', '准确的', '準確的'],
        ['gradual', 'happening in small steps', '逐渐的', '逐漸的'],
        ['reliable', 'able to be trusted', '可靠的', '可靠的'],
        ['urgent', 'requiring immediate action', '紧急的', '緊急的'],
      ],
    ] },
    { end: 8000, groups: [
      [
        ['ambiguity', 'the possibility of more than one interpretation', '歧义', '歧義'],
        ['incentive', 'something that motivates action', '激励因素', '激勵因素'],
        ['analogy', 'a comparison used to explain an idea', '类比', '類比'],
        ['resilience', 'the ability to recover after difficulty', '复原力', '復原力'],
        ['discrepancy', 'a mismatch between things that should agree', '不一致之处', '不一致之處'],
      ], [
        ['alleviate', 'to make suffering less severe', '缓解', '緩解'],
        ['scrutinize', 'to examine with great care', '仔细审查', '仔細審查'],
        ['undermine', 'to weaken something gradually', '逐渐削弱', '逐漸削弱'],
        ['reconcile', 'to restore friendly relations', '使和解', '使和解'],
        ['prohibit', 'to forbid by a rule or law', '禁止', '禁止'],
      ], [
        ['obsolete', 'no longer in use', '过时的', '過時的'],
        ['impartial', 'fair to all sides', '公正的', '公正的'],
        ['plausible', 'seeming likely to be true', '貌似可信的', '貌似可信的'],
        ['scarce', 'in very short supply', '稀缺的', '稀缺的'],
        ['versatile', 'suited to many different uses', '多用途的', '多用途的'],
      ],
    ] },
  ];
  if (typeof module !== 'undefined') module.exports = bands;
  else root.GlanceVocabularyBank = bands;
})(globalThis);
