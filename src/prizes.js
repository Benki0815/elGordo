/**
 * SELAE Loteria de Navidad prize calculator and ticket evaluator.
 *
 * All base amounts are per decimo (20 EUR stake = 1/10th of a 200 EUR serie).
 * Leading zeros are strictly preserved on formatted 5-digit strings (e.g. "07849").
 */

export const DECIMO_PRICE_EUR = 20;
export const SERIE_PRICE_EUR = 200;
export const TAX_FREE_THRESHOLD_PER_DECIMO_EUR = 40_000;
export const TAX_RATE = 0.2;

export const MAJOR_PRIZE_META = [
  { index: 0, key: 'gordo', label: 'El Gordo (1. Preis)', perDecimo: 400_000, perSerie: 4_000_000 },
  { index: 1, key: 'segundo', label: '2. Preis', perDecimo: 125_000, perSerie: 1_250_000 },
  { index: 2, key: 'tercero', label: '3. Preis', perDecimo: 50_000, perSerie: 500_000 },
  { index: 3, key: 'cuarto1', label: '4. Preis (1)', perDecimo: 20_000, perSerie: 200_000 },
  { index: 4, key: 'cuarto2', label: '4. Preis (2)', perDecimo: 20_000, perSerie: 200_000 },
  { index: 5, key: 'quinto1', label: '5. Preis (1)', perDecimo: 6_000, perSerie: 60_000 },
  { index: 6, key: 'quinto2', label: '5. Preis (2)', perDecimo: 6_000, perSerie: 60_000 },
  { index: 7, key: 'quinto3', label: '5. Preis (3)', perDecimo: 6_000, perSerie: 60_000 },
  { index: 8, key: 'quinto4', label: '5. Preis (4)', perDecimo: 6_000, perSerie: 60_000 },
  { index: 9, key: 'quinto5', label: '5. Preis (5)', perDecimo: 6_000, perSerie: 60_000 },
  { index: 10, key: 'quinto6', label: '5. Preis (6)', perDecimo: 6_000, perSerie: 60_000 },
  { index: 11, key: 'quinto7', label: '5. Preis (7)', perDecimo: 6_000, perSerie: 60_000 },
  { index: 12, key: 'quinto8', label: '5. Preis (8)', perDecimo: 6_000, perSerie: 60_000 },
];

export function normalizeTicketNumber(input) {
  if (input === null || input === undefined) {
    throw new Error('Ticket number is required');
  }
  const raw = String(input).trim().replace(/\./g, '');
  if (!/^\d{1,5}$/.test(raw)) {
    throw new Error(`Invalid ticket number: ${input}`);
  }
  const num = Number.parseInt(raw, 10);
  if (num < 0 || num > 99_999) {
    throw new Error(`Ticket number out of range: ${input}`);
  }
  return {
    padded: String(num).padStart(5, '0'),
    unpadded: String(num),
    int: num,
  };
}

export function formatTicketNumber(num) {
  if (num === null || num === undefined || Number.isNaN(Number(num))) {
    return null;
  }
  return String(Number.parseInt(String(num), 10)).padStart(5, '0');
}

function isAdjacent(num, target) {
  const prev = (target - 1 + 100_000) % 100_000;
  const next = (target + 1) % 100_000;
  return num === prev || num === next;
}

function sameCentena(a, b) {
  return Math.floor(a / 100) === Math.floor(b / 100);
}

/**
 * Computes net payout after Spanish Hacienda lottery tax:
 * First 40,000 EUR per decimo are tax-free; 20% tax applies only to the excess.
 */
export function computeNetPayoutPerDecimo(grossPerDecimo) {
  if (grossPerDecimo <= TAX_FREE_THRESHOLD_PER_DECIMO_EUR) {
    return { gross: grossPerDecimo, tax: 0, net: grossPerDecimo };
  }
  const taxable = grossPerDecimo - TAX_FREE_THRESHOLD_PER_DECIMO_EUR;
  const tax = Math.round(taxable * TAX_RATE * 100) / 100;
  return {
    gross: grossPerDecimo,
    tax,
    net: Math.round((grossPerDecimo - tax) * 100) / 100,
  };
}

/**
 * Computes cumulative SELAE prizes per decimo (20 EUR) from primeros[0..12] and pedreaSet.
 */
export function calculatePrizeBreakdown(ticketNumber, primeros = [], pedreaSet = new Set()) {
  const { int: num, padded } = normalizeTicketNumber(ticketNumber);
  const categories = [];
  let isMajorBall = false;

  const p = (idx) => {
    const val = primeros[idx];
    if (val === null || val === undefined) return null;
    const parsed = Number.parseInt(String(val), 10);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 99_999 ? parsed : null;
  };

  const gordo = p(0);
  const segundo = p(1);
  const tercero = p(2);
  const cuarto1 = p(3);
  const cuarto2 = p(4);

  // 1. Preis (El Gordo)
  if (gordo !== null) {
    if (num === gordo) {
      isMajorBall = true;
      categories.push({ code: 'gordo', label: 'El Gordo (1. Preis)', perDecimo: 400_000, major: true });
    } else {
      if (isAdjacent(num, gordo)) {
        categories.push({ code: 'aprox1', label: 'Aproximación El Gordo (±1)', perDecimo: 2_000, major: true });
      }
      if (sameCentena(num, gordo)) {
        categories.push({ code: 'centena1', label: 'Centena El Gordo', perDecimo: 100, major: false });
      }
      if (num % 100 === gordo % 100) {
        categories.push({ code: 'term1', label: '2 Endziffern El Gordo', perDecimo: 100, major: false });
      }
      if (num % 10 === gordo % 10) {
        categories.push({ code: 'reintegro', label: 'Reintegro (Endziffer El Gordo)', perDecimo: 20, major: false });
      }
    }
  }

  // 2. Preis
  if (segundo !== null) {
    if (num === segundo) {
      isMajorBall = true;
      categories.push({ code: 'segundo', label: '2. Preis', perDecimo: 125_000, major: true });
    } else {
      if (isAdjacent(num, segundo)) {
        categories.push({ code: 'aprox2', label: 'Aproximación 2. Preis (±1)', perDecimo: 1_250, major: true });
      }
      if (sameCentena(num, segundo)) {
        categories.push({ code: 'centena2', label: 'Centena 2. Preis', perDecimo: 100, major: false });
      }
      if (num % 100 === segundo % 100) {
        categories.push({ code: 'term2', label: '2 Endziffern 2. Preis', perDecimo: 100, major: false });
      }
    }
  }

  // 3. Preis
  if (tercero !== null) {
    if (num === tercero) {
      isMajorBall = true;
      categories.push({ code: 'tercero', label: '3. Preis', perDecimo: 50_000, major: true });
    } else {
      if (isAdjacent(num, tercero)) {
        categories.push({ code: 'aprox3', label: 'Aproximación 3. Preis (±1)', perDecimo: 960, major: true });
      }
      if (sameCentena(num, tercero)) {
        categories.push({ code: 'centena3', label: 'Centena 3. Preis', perDecimo: 100, major: false });
      }
      if (num % 100 === tercero % 100) {
        categories.push({ code: 'term3', label: '2 Endziffern 3. Preis', perDecimo: 100, major: false });
      }
    }
  }

  // 4. Preise (2 numbers, each centena accumulates independently)
  for (const [idx, cuarto] of [
    [1, cuarto1],
    [2, cuarto2],
  ]) {
    if (cuarto === null) continue;
    if (num === cuarto) {
      isMajorBall = true;
      categories.push({ code: `cuarto${idx}`, label: `4. Preis`, perDecimo: 20_000, major: true });
    } else if (sameCentena(num, cuarto)) {
      categories.push({ code: `centena4_${idx}`, label: 'Centena 4. Preis', perDecimo: 100, major: false });
    }
  }

  // 5. Preise (8 numbers)
  for (let i = 5; i <= 12; i++) {
    const quinto = p(i);
    if (quinto !== null && num === quinto) {
      isMajorBall = true;
      categories.push({ code: `quinto${i - 4}`, label: '5. Preis', perDecimo: 6_000, major: true });
    }
  }

  // Pedrea (1,794 numbers — mutually exclusive with drawing one of the 13 major balls,
  // but cumulative with centenas, terminaciones, aproximaciones, and reintegro)
  if (!isMajorBall && pedreaSet && pedreaSet.has(num)) {
    categories.push({ code: 'pedrea', label: 'Pedrea', perDecimo: 100, major: false });
  }

  const perDecimo = categories.reduce((sum, c) => sum + c.perDecimo, 0);
  return {
    nummer: padded,
    perDecimo,
    categories,
  };
}

/**
 * Evaluates a user's ticket list against either:
 *  - structured draw data { primeros, pedreaSet } (RTVE / simulation), OR
 *  - flat prize map { prizePerDecimoByInt: Map<number, number> } (El Mundo / Vocento fallback).
 */
export function evaluateTickets(tickets, drawData) {
  const results = tickets.map((ticket) => {
    const norm = normalizeTicketNumber(ticket.nummer);
    const anzahl = Number(ticket.anzahl ?? 1);
    const preisEur = Number(ticket.preis_eur ?? DECIMO_PRICE_EUR);
    const stakeEur = Math.round(anzahl * preisEur * 100) / 100;
    const decimoFactor = (preisEur / DECIMO_PRICE_EUR) * anzahl;

    let perDecimo = 0;
    let categories = [];

    if (drawData.mode === 'structured') {
      const breakdown = calculatePrizeBreakdown(norm.padded, drawData.primeros, drawData.pedreaSet);
      perDecimo = breakdown.perDecimo;
      categories = breakdown.categories;
    } else if (drawData.mode === 'flat') {
      const rawPerDecimo = drawData.prizePerDecimoByInt.get(norm.int) ?? 0;
      perDecimo = Math.round(rawPerDecimo * 100) / 100;
      if (perDecimo > 0) {
        categories = [
          {
            code: 'total',
            label: perDecimo === 20 ? 'Reintegro / Kleingewinn' : 'Gewinn (Summen-Feed)',
            perDecimo,
            major: perDecimo >= 1_000,
          },
        ];
      }
    }

    const payoutEur = Math.round(perDecimo * decimoFactor * 100) / 100;
    const taxInfo = computeNetPayoutPerDecimo(perDecimo);
    const netPayoutEur = Math.round(taxInfo.net * decimoFactor * 100) / 100;
    const taxEur = Math.round(taxInfo.tax * decimoFactor * 100) / 100;

    return {
      nummer: norm.padded,
      anzahl,
      preisEur,
      stakeEur,
      perDecimoEur: perDecimo,
      payoutEur,
      taxEur,
      netPayoutEur,
      isWinner: payoutEur > 0,
      isMajorWin: payoutEur >= 1_000,
      categories,
      verification: null,
    };
  });

  const totalStakeEur = Math.round(results.reduce((s, r) => s + r.stakeEur, 0) * 100) / 100;
  const totalPayoutEur = Math.round(results.reduce((s, r) => s + r.payoutEur, 0) * 100) / 100;
  const totalNetPayoutEur = Math.round(results.reduce((s, r) => s + r.netPayoutEur, 0) * 100) / 100;
  const totalTaxEur = Math.round(results.reduce((s, r) => s + r.taxEur, 0) * 100) / 100;
  const winningCount = results.filter((r) => r.isWinner).length;

  return {
    tickets: results,
    totals: {
      ticketCount: results.length,
      winningCount,
      stakeEur: totalStakeEur,
      payoutEur: totalPayoutEur,
      taxEur: totalTaxEur,
      netPayoutEur: totalNetPayoutEur,
      balanceEur: Math.round((totalPayoutEur - totalStakeEur) * 100) / 100,
      netBalanceEur: Math.round((totalNetPayoutEur - totalStakeEur) * 100) / 100,
    },
  };
}
