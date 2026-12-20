export const DEFAULT_CONFIG = {
  mode: 'auto', // 'auto' | 'manual_on' | 'manual_off'
  intervalSeconds: 15,
  crossCheckVocento: true,
  scheduler: {
    date: '2026-12-22',
    startTime: '08:45',
    endTime: '15:00',
    timezone: 'Europe/Berlin',
  },
};

export const DEFAULT_LOSE = {
  spiel: 'Lotería de Navidad (El Gordo)',
  jahr: 2026,
  einsatz_gesamt_eur: 200.0,
  lose: [
    { nummer: '43351', anzahl: 1, preis_eur: 20.0 },
    { nummer: '32272', anzahl: 1, preis_eur: 20.0 },
    { nummer: '70693', anzahl: 1, preis_eur: 20.0 },
    { nummer: '97874', anzahl: 1, preis_eur: 20.0 },
    { nummer: '54415', anzahl: 1, preis_eur: 20.0 },
    { nummer: '21796', anzahl: 1, preis_eur: 20.0 },
    { nummer: '99410', anzahl: 1, preis_eur: 20.0 },
    { nummer: '30028', anzahl: 1, preis_eur: 20.0 },
    { nummer: '07849', anzahl: 1, preis_eur: 20.0 },
    { nummer: '82471', anzahl: 1, preis_eur: 20.0 },
  ],
};

// Real 2025 draw major prizes (used for realistic 2025 simulation mode)
export const REAL_2025_PRIMEROS = [
  79432, // El Gordo (1. Preis)
  70048, // 2. Preis
  90693, // 3. Preis
  78477, // 4. Preis #1
  25508, // 4. Preis #2
  23112, // 5. Preis #1
  60649, // 5. Preis #2
  77715, // 5. Preis #3
  25412, // 5. Preis #4
  61366, // 5. Preis #5
  94273, // 5. Preis #6
  41716, // 5. Preis #7
  18669, // 5. Preis #8
];
