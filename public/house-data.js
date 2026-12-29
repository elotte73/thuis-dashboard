// Woning: plattegronden uit de verkoopbrochure, omgerekend naar meters.
// x = van links naar rechts (gezien vanaf de straat), z = van achter (0) naar voor (straatkant).
// Punten zijn opgemeten op de plattegronden (pixels) en hieronder omgezet met de schaal van elke tekening.
(function () {
  // Begane grond en 1e verdieping: 8,26 m = 435 px -> 52,7 px/m. Oorsprong = linkerbovenhoek buitenmuur begane grond.
  const S1 = 52.7;
  const g = (pts) => pts.map(([x, y]) => [+((x - 180) / S1).toFixed(2), +((y - 105) / S1).toFixed(2)]);
  // 1e verdieping ligt op de tekening 12 px lager dan de begane grond
  const f = (pts) => pts.map(([x, y]) => [+((x - 180) / S1).toFixed(2), +((y - 12 - 105) / S1).toFixed(2)]);
  // Zolder: 5,15 m = 289 px -> 56,1 px/m; rechterdeel begint op 252 px (begane grond: 236 px)
  const S3 = 56.1;
  const z = (pts) => pts.map(([x, y]) => [+((x - 165) / S3).toFixed(2), +((y - 252) / S3 + (236 - 105) / S1).toFixed(2)]);

  const floors = [
    {
      id: 'kelder', name: 'Kelder', level: -1, height: 2.3,
      outline: [[0.3, 6.6], [4.86, 6.6], [4.86, 9.57], [0.3, 9.57]],
      rooms: [
        { id: 'kelder', name: 'Kelder', type: 'storage', poly: [[0.45, 6.75], [4.71, 6.75], [4.71, 9.42], [0.45, 9.42]], zones: ['Kelder', 'Voorraadkast'] },
        { id: 'kelder-trap', name: '', type: 'stairs', poly: [[0.45, 6.75], [1.6, 6.75], [1.9, 7.7], [0.45, 7.7]] },
      ],
    },
    {
      id: 'begane-grond', name: 'Begane grond', level: 0, height: 2.8,
      outline: g([[180, 105], [437, 105], [437, 236], [648, 236], [648, 828], [565, 828], [545, 858], [447, 858], [425, 828], [330, 828], [330, 765], [180, 765]]),
      rooms: [
        { id: 'woonkeuken', name: '', type: 'living', poly: g([[196, 120], [423, 120], [423, 250], [632, 250], [632, 812], [565, 812], [540, 842], [447, 842], [422, 812], [345, 812], [345, 578], [405, 578], [405, 330], [196, 330]]) },
        { id: 'keuken', name: 'Keuken', type: 'label', at: g([[310, 235]])[0], zones: ['Keuken'], light: g([[196, 120], [423, 120], [423, 330], [196, 330]]) },
        { id: 'eetkamer', name: 'Eetkamer', type: 'label', at: g([[520, 400]])[0], zones: ['Woonkamer'], light: g([[405, 250], [632, 250], [632, 540], [405, 540]]) },
        { id: 'woonkamer', name: 'Woonkamer', type: 'label', at: g([[480, 690]])[0], zones: ['Woonkamer'], light: g([[345, 540], [632, 540], [632, 812], [565, 812], [540, 842], [447, 842], [422, 812], [345, 812]]) },
        { id: 'bijkeuken', name: 'Bijkeuken', type: 'utility', poly: g([[196, 335], [352, 335], [352, 445], [196, 445]]), zones: ['Bijkeuken'] },
        { id: 'kast', name: 'Kast', type: 'storage', poly: g([[358, 335], [385, 335], [405, 368], [405, 445], [358, 445]]) },
        { id: 'trap', name: '', type: 'stairs', poly: g([[196, 450], [405, 450], [405, 505], [196, 505]]) },
        { id: 'hal', name: 'Hal', type: 'hall', poly: g([[196, 505], [405, 505], [405, 575], [345, 575], [345, 750], [196, 750]]), zones: ['Gang'] },
        { id: 'toilet', name: 'Toilet', type: 'bath', poly: g([[196, 568], [250, 568], [250, 636], [196, 636]]) },
        { id: 'meterkast', name: 'Meterkast', type: 'storage', poly: g([[318, 700], [343, 700], [343, 748], [318, 748]]), zones: ['Meterkast'] },
        { id: 'overkapping', name: 'Overkapping', type: 'porch', poly: g([[440, 108], [648, 108], [648, 234], [440, 234]]), outside: true },
      ],
      // open zijde van het poppenhuis: de lange rechtermuur
    },
    {
      id: 'eerste', name: '1e verdieping', level: 1, height: 2.7,
      outline: f([[180, 120], [437, 120], [437, 248], [648, 248], [648, 842], [330, 842], [330, 805], [180, 805]]),
      rooms: [
        { id: 'slk-achter', name: 'Slaapkamer Joost', type: 'bed', poly: f([[196, 135], [423, 135], [423, 343], [196, 343]]), zones: ['Slaapkamer Joost'] },
        { id: 'werkkamer', name: 'Hobbykamer', type: 'office', poly: f([[428, 263], [632, 263], [632, 460], [428, 460]]), zones: ['Hobby kamer'] },
        { id: 'badkamer-1', name: 'Badkamer', type: 'bath', poly: f([[196, 347], [332, 347], [332, 458], [196, 458]]) },
        { id: 'overloop', name: 'Overloop', type: 'hall', poly: f([[336, 347], [425, 347], [425, 634], [196, 634], [196, 462], [336, 462]]), zones: ['Eerste verdieping'] },
        { id: 'kast-1', name: '', type: 'storage', poly: f([[425, 412], [456, 412], [456, 460], [425, 460]]) },
        { id: 'trap-1', name: '', type: 'stairs', poly: f([[196, 462], [355, 462], [355, 540], [196, 540]]) },
        { id: 'badkamer-2', name: 'Badkamer', type: 'bath', poly: f([[428, 466], [632, 466], [632, 634], [428, 634]]) },
        { id: 'toilet-1', name: 'Toilet', type: 'bath', poly: f([[196, 593], [272, 593], [272, 655], [196, 655]]) },
        { id: 'walkin', name: 'Inloopkast', type: 'storage', poly: f([[196, 659], [340, 659], [340, 790], [196, 790]]) },
        { id: 'slk-voor', name: 'Slaapkamer Erik en Pauline', type: 'bed', poly: f([[345, 639], [632, 639], [632, 827], [345, 827]]), zones: ['Slaapkamer Erik en Pauline'] },
      ],
    },
    {
      id: 'zolder', name: 'Zolder', level: 2, height: 2.4, attic: true,
      outline: z([[165, 117], [440, 117], [440, 252], [663, 252], [663, 887], [325, 887], [325, 845], [165, 845]]),
      rooms: [
        { id: 'zolder-4', name: 'Opslag', type: 'attic', poly: z([[281, 133], [325, 133], [325, 368], [548, 368], [548, 580], [412, 580], [412, 484], [281, 484]]), zones: ['Opslag ruimte zolder', 'Zolder'] },
        { id: 'zolder-5', name: 'Hobbykamer zolder', type: 'attic', poly: z([[281, 620], [352, 620], [352, 580], [548, 580], [548, 868], [325, 868], [325, 734], [281, 734]]), zones: ['Hobby Kamer'] },
        { id: 'overloop-2', name: 'Overloop', type: 'hall', poly: z([[352, 484], [412, 484], [412, 580], [352, 580]]) },
        { id: 'trap-2', name: '', type: 'stairs', poly: z([[281, 484], [350, 484], [350, 620], [281, 620]]) },
      ],
    },
    {
      id: 'garage', name: 'Garage', level: 0, height: 2.6, detached: true,
      // vrijstaand rechts-achter het huis, lange zijde langs de tuin, deur naar de oprit
      outline: [[10.2, -3.6], [16.85, -3.6], [16.85, -0.73], [10.2, -0.73]],
      rooms: [
        { id: 'garage', name: 'Garage', type: 'garage', poly: [[10.4, -3.4], [16.65, -3.4], [16.65, -0.93], [10.4, -0.93]], zones: ['Garage'] },
      ],
    },
    {
      id: 'buiten', name: 'Buiten', level: 0, height: 0, outdoor: true,
      outline: [[-2.5, -5.5], [18, -5.5], [18, 17.5], [-2.5, 17.5]],
      rooms: [
        { id: 'tuin', name: 'Tuin', type: 'garden', poly: [[-1.5, -4.8], [9.4, -4.8], [9.4, -0.6], [-1.5, -0.6]], zones: ['Om het huis'] },
        { id: 'tuinhuis', name: 'Tuinhuis', type: 'shed', poly: [[-1.2, -4.4], [1.3, -4.4], [1.3, -2.6], [-1.2, -2.6]], zones: ['Tuinhuis'] },
        { id: 'voortuin', name: 'Voortuin', type: 'garden', poly: [[-1.5, 14.6], [9.4, 14.6], [9.4, 16.6], [-1.5, 16.6]] },
        { id: 'oprit', name: 'Oprit', type: 'drive', poly: [[9.4, -0.6], [12.2, -0.6], [12.2, 16.6], [9.4, 16.6]] },
      ],
    },
  ];

  // Grenzen van het huis (zonder buiten) voor schaal en camera
  window.HOUSE = { floors };
})();
