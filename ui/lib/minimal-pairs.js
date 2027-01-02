// Each group has two examples of the same one-phoneme contrast.
(function (root) {
  'use strict';
  const term = (word, ipa, meaning, example) => ({ word, ipa, meaning, example });
  const groups = [
    { label: '/ɪ/ · /iː/', pairs: [
      [term('ship', '/ʃɪp/', 'pairShip', 'pairShipExample'), term('sheep', '/ʃiːp/', 'pairSheep', 'pairSheepExample')],
      [term('sit', '/sɪt/', 'pairSit', 'pairSitExample'), term('seat', '/siːt/', 'pairSeat', 'pairSeatExample')],
    ] },
    { label: '/r/ · /l/', pairs: [
      [term('rice', '/raɪs/', 'pairRice', 'pairRiceExample'), term('lice', '/laɪs/', 'pairLice', 'pairLiceExample')],
      [term('right', '/raɪt/', 'pairRight', 'pairRightExample'), term('light', '/laɪt/', 'pairLight', 'pairLightExample')],
    ] },
    { label: '/θ/ · /s/', pairs: [
      [term('think', '/θɪŋk/', 'pairThink', 'pairThinkExample'), term('sink', '/sɪŋk/', 'pairSink', 'pairSinkExample')],
      [term('thick', '/θɪk/', 'pairThick', 'pairThickExample'), term('sick', '/sɪk/', 'pairSick', 'pairSickExample')],
    ] },
    { label: '/æ/ · /ɛ/', pairs: [
      [term('bad', '/bæd/', 'pairBad', 'pairBadExample'), term('bed', '/bɛd/', 'pairBed', 'pairBedExample')],
      [term('man', '/mæn/', 'pairMan', 'pairManExample'), term('men', '/mɛn/', 'pairMen', 'pairMenExample')],
    ] },
    { label: '/v/ · /w/', pairs: [
      [term('vest', '/vɛst/', 'pairVest', 'pairVestExample'), term('west', '/wɛst/', 'pairWest', 'pairWestExample')],
      [term('vine', '/vaɪn/', 'pairVine', 'pairVineExample'), term('wine', '/waɪn/', 'pairWine', 'pairWineExample')],
    ] },
    { label: '/p/ · /b/', pairs: [
      [term('pear', '/pɛr/', 'pairPear', 'pairPearExample'), term('bear', '/bɛr/', 'pairBear', 'pairBearExample')],
      [term('park', '/pɑrk/', 'pairPark', 'pairParkExample'), term('bark', '/bɑrk/', 'pairBark', 'pairBarkExample')],
    ] },
    { label: '/ʃ/ · /s/', pairs: [
      [term('shine', '/ʃaɪn/', 'pairShine', 'pairShineExample'), term('sign', '/saɪn/', 'pairSign', 'pairSignExample')],
      [term('shell', '/ʃɛl/', 'pairShell', 'pairShellExample'), term('sell', '/sɛl/', 'pairSell', 'pairSellExample')],
    ] },
    { label: '/f/ · /v/', pairs: [
      [term('fan', '/fæn/', 'pairFan', 'pairFanExample'), term('van', '/væn/', 'pairVan', 'pairVanExample')],
      [term('safe', '/seɪf/', 'pairSafe', 'pairSafeExample'), term('save', '/seɪv/', 'pairSave', 'pairSaveExample')],
    ] },
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = groups;
  else root.GlanceMinimalPairs = groups;
})(globalThis);
