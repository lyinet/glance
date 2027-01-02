// Teaching splits, not substring matches. A plus sign marks a boundary in the
// spelling on the card. A word with two roots only needs to be listed once.
(function (root) {
  'use strict';
  const roots = [
    ['port', 'partPort', 'storyPort',
      'port port+able port+er trans+port trans+port+er trans+port+able trans+port+ation im+port im+port+er im+port+ation ex+port ex+port+er ex+port+ation sup+port sup+port+er re+port re+port+er'],
    ['spect', 'partSpect', 'storySpect',
      'in+spect in+spect+ion in+spect+or spect+ator spect+acle re+spect re+spect+ful dis+re+spect dis+re+spect+ful pro+spect pro+spect+ive retro+spect retro+spect+ive per+spect+ive'],
    ['dict', 'partDict', 'storyDict',
      'dict+ate dict+ation dict+ator dict+ion dict+ion+ary pre+dict pre+dict+ion pre+dict+able un+pre+dict+able pre+dict+or contra+dict contra+dict+ion'],
    ['scrib', 'partScrib', 'storyScrib',
      'scribe script de+scribe de+script+ion de+script+ive in+scribe in+script+ion pre+scribe pre+script+ion sub+scribe sub+scrib+er sub+script+ion tran+scribe tran+script tran+script+ion post+script'],
    ['tract', 'partTract', 'storyTract',
      'tract+ion tract+or at+tract at+tract+ion at+tract+ive dis+tract dis+tract+ion con+tract con+tract+ion con+tract+or ex+tract ex+tract+ion re+tract sub+tract sub+tract+ion'],
    ['struct', 'partStruct', 'storyStruct',
      'struct+ure struct+ural con+struct con+struct+ion con+struct+ive re+con+struct re+con+struct+ion re+struct+ure in+struct in+struct+ion in+struct+or de+struct+ion'],
    ['form', 'partForm', 'storyForm',
      'form form+al form+ation in+form in+form+al in+form+ation re+form re+form+er trans+form trans+form+ation de+form uni+form'],
    ['graph', 'partGraph', 'storyGraph',
      'graph graph+ic photo+graph photo+graph+er photo+graph+y tele+graph geo+graph+y auto+graph bio+graph+y bio+graph+ic+al auto+bio+graph+y phon+o+graph'],
    ['phon', 'partPhon', 'storyPhon',
      'phone tele+phone micro+phone head+phone ear+phone smart+phone homo+phone phon+etic phon+ic'],
    ['bio', 'partBio', 'storyBio',
      'bio bio+logy bio+logist bio+logic+al micro+bio+logy bio+sphere bio+technology'],
    ['ject', 'partJect', 'storyJect',
      'e+ject e+ject+ion in+ject in+ject+ion inter+ject re+ject re+ject+ion pro+ject pro+ject+ion pro+ject+or ob+ject ob+ject+ion sub+ject'],
    ['vis', 'partVis', 'storyVis',
      'vis+ion tele+vis+ion vis+ible in+vis+ible vis+ibil+ity vis+ual vis+ual+ize vis+it vis+it+or re+vise re+vis+ion super+vise super+vis+or'],
    ['aud', 'partAud', 'storyAud',
      'aud+ible in+aud+ible aud+ience aud+io aud+it aud+it+ion aud+it+or aud+it+orium aud+io+vis+ual'],
    ['cred', 'partCred', 'storyCred',
      'cred+ible in+cred+ible cred+ibil+ity cred+it cred+it+or dis+cred+it'],
    ['act', 'storyActMeaning', 'storyAct',
      'act act+ion act+or act+ive act+iv+ity in+act+ive re+act re+act+ion inter+act inter+act+ion inter+act+ive'],
    ['play', 'storyPlayMeaning', 'storyPlay',
      'play play+er play+ful play+ful+ly play+able re+play re+play+able mis+play over+play under+play'],
    ['read', 'storyReadMeaning', 'storyRead',
      'read read+er read+able re+read mis+read un+read un+read+able'],
    ['write', 'storyWriteMeaning', 'storyWrite',
      'write writ+er writ+ing re+write re+writ+ing mis+write over+write hand+write hand+writ+ing'],
    ['build', 'storyBuildMeaning', 'storyBuild',
      'build build+er build+ing re+build re+build+ing over+build'],
    ['help', 'storyHelpMeaning', 'storyHelp',
      'help help+er help+ful help+ful+ly help+ful+ness help+less help+less+ness un+help+ful'],
    ['kind', 'storyKindMeaning', 'storyKind',
      'kind kind+ly kind+ness un+kind un+kind+ly un+kind+ness'],
    ['happy', 'storyHappyMeaning', 'storyHappy',
      'happy happi+ness happi+ly un+happy un+happi+ness un+happi+ly'],
    ['move', 'storyMoveMeaning', 'storyMove',
      'move move+ment mov+er mov+ing mov+able im+mov+able re+move re+mov+able'],
    ['care', 'storyCareMeaning', 'storyCare',
      'care care+ful care+ful+ly care+less care+less+ly care+less+ness car+ing'],
    ['use', 'storyUseMeaning', 'storyUse',
      'use use+ful use+less use+ful+ness us+er us+able re+use re+us+able mis+use over+use'],
    ['hope', 'storyHopeMeaning', 'storyHope',
      'hope hope+ful hope+ful+ly hope+less hope+less+ness'],
    ['view', 'storyViewMeaning', 'storyView',
      'view view+er pre+view re+view re+view+er inter+view inter+view+er over+view'],
    ['work', 'storyWorkMeaning', 'storyWork',
      'work work+er re+work over+work work+able un+work+able team+work home+work'],
  ].map(([id, meaning, hint, words]) => ({ id, meaning, hint, words: words.split(' ') }));

  // Variants are recognized only inside a listed split.
  const variants = {
    scribe: 'scrib', script: 'scrib', phone: 'phon', vise: 'vis', writ: 'write', happi: 'happy',
    mov: 'move', car: 'care', us: 'use',
  };
  const prefixes = {
    un: 'partUn', re: 'partRe', dis: 'partDis', mis: 'partMis', pre: 'partPre', over: 'partOver',
    under: 'partUnder', inter: 'partInter', tele: 'partTele', trans: 'storyAcross', tran: 'storyAcross',
    im: 'storyIn', in: 'storyIn', ex: 'storyOut', e: 'storyOut', sup: 'storyBelow', sub: 'storyBelow',
    pro: 'storyForward', retro: 'storyBack', per: 'storyThrough', contra: 'storyAgainst',
    de: 'storyDown', post: 'storyAfter', at: 'storyToward', ob: 'storyToward', con: 'storyTogether',
    uni: 'storyOne', photo: 'storyLight', geo: 'storyEarth', auto: 'storySelf', micro: 'storySmall',
    head: 'storyHead', ear: 'storyEar', smart: 'storySmart', homo: 'storySame', super: 'storyAbove',
    hand: 'storyHand', team: 'storyTeam', home: 'storyHome',
  };
  const suffixes = {
    able: 'partAble', ible: 'partAble', ibil: 'partAble', ness: 'partNess', ful: 'partFul', less: 'partLess',
    ment: 'partMent', ly: 'partLy', er: 'partEr', or: 'partEr', ator: 'partEr', ion: 'partTion',
    ation: 'partTion', ure: 'partMent', ural: 'storyRelated', ive: 'storyQuality', iv: 'storyQuality',
    al: 'storyRelated', ic: 'storyRelated', etic: 'storyRelated', ual: 'storyRelated',
    ate: 'storyMake', ize: 'storyMake', ary: 'storyCollection', y: 'storyField', ity: 'partNess',
    logy: 'storyStudy', logist: 'storyScientist', logic: 'storyStudy', sphere: 'storySphere',
    technology: 'storyTechnology', acle: 'storyThing', orium: 'storyPlace',
    o: 'storyLink', it: 'storyStem', io: 'storyStem', ience: 'storyGroup',
    s: 'storyPlural', es: 'storyPlural', d: 'storyPast', ed: 'storyPast', ing: 'storyOngoing',
  };
  const table = { roots, variants, prefixes, suffixes };
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
  else root.GlanceRootTable = table;
})(globalThis);
