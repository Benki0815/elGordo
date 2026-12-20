import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOSE, REAL_2025_PRIMEROS } from '../src/defaults.js';
import {
  calculatePrizeBreakdown,
  computeNetPayoutPerDecimo,
  evaluateTickets,
  normalizeTicketNumber,
} from '../src/prizes.js';

test('normalizeTicketNumber strictly preserves leading zeros', () => {
  assert.deepEqual(normalizeTicketNumber('07849'), {
    padded: '07849',
    unpadded: '7849',
    int: 7849,
  });
  assert.deepEqual(normalizeTicketNumber('00000'), {
    padded: '00000',
    unpadded: '0',
    int: 0,
  });
  assert.deepEqual(normalizeTicketNumber(42), {
    padded: '00042',
    unpadded: '42',
    int: 42,
  });
  assert.throws(() => normalizeTicketNumber('100000'));
  assert.throws(() => normalizeTicketNumber('abc'));
});

test('calculatePrizeBreakdown computes El Gordo and cumulative secondary prizes accurately', () => {
  const primeros = REAL_2025_PRIMEROS; // El Gordo = 79432, 2nd = 70048, 3rd = 90693
  const pedreaSet = new Set([7849, 32, 79431]);

  // Exact El Gordo
  const gordo = calculatePrizeBreakdown('79432', primeros, pedreaSet);
  assert.equal(gordo.perDecimo, 400_000);
  assert.equal(gordo.categories.length, 1);

  // Adjacent to El Gordo (79431): Aproximacion 2,000 + Centena 100 + Pedrea 100 = 2,200
  const approx = calculatePrizeBreakdown('79431', primeros, pedreaSet);
  assert.equal(approx.perDecimo, 2_200);

  // Last 2 digits of El Gordo (00032): 2 Endziffern 100 + Reintegro 20 + Pedrea 100 = 220
  const term = calculatePrizeBreakdown('00032', primeros, pedreaSet);
  assert.equal(term.nummer, '00032');
  assert.equal(term.perDecimo, 220);

  // Leading-zero ticket winning Pedrea only
  const pedrea = calculatePrizeBreakdown('07849', primeros, pedreaSet);
  assert.equal(pedrea.nummer, '07849');
  assert.equal(pedrea.perDecimo, 100);
});

test('calculatePrizeBreakdown handles 00000 / 99999 adjacency wrap', () => {
  const primeros = [0, null, null, null, null, null, null, null, null, null, null, null, null];
  const prev = calculatePrizeBreakdown('99999', primeros, new Set());
  assert.equal(prev.perDecimo, 2_000); // anterior to 00000
  const next = calculatePrizeBreakdown('00001', primeros, new Set());
  assert.equal(next.perDecimo, 2_100); // posterior (2,000) + same centena 000xx (100)
});

test('computeNetPayoutPerDecimo applies Spanish Hacienda 20% tax above 40,000 EUR', () => {
  assert.deepEqual(computeNetPayoutPerDecimo(20_000), { gross: 20_000, tax: 0, net: 20_000 });
  assert.deepEqual(computeNetPayoutPerDecimo(400_000), { gross: 400_000, tax: 72_000, net: 328_000 });
  assert.deepEqual(computeNetPayoutPerDecimo(125_000), { gross: 125_000, tax: 17_000, net: 108_000 });
  assert.deepEqual(computeNetPayoutPerDecimo(50_000), { gross: 50_000, tax: 2_000, net: 48_000 });
});

test('evaluateTickets hits user real tickets 32272 (20 EUR) and 70693 (100 EUR) on 2025 draw', () => {
  const eval2025 = evaluateTickets(DEFAULT_LOSE.lose, {
    mode: 'structured',
    primeros: REAL_2025_PRIMEROS,
    pedreaSet: new Set(),
  });
  assert.equal(eval2025.totals.stakeEur, 200);
  assert.equal(eval2025.totals.winningCount, 2);
  assert.equal(eval2025.totals.payoutEur, 120);
  assert.equal(eval2025.totals.balanceEur, -80);

  const byNum = Object.fromEntries(eval2025.tickets.map((t) => [t.nummer, t]));
  assert.equal(byNum['32272'].payoutEur, 20);
  assert.equal(byNum['70693'].payoutEur, 100);
  assert.equal(byNum['07849'].nummer, '07849');
  assert.equal(byNum['07849'].payoutEur, 0);
});

test('evaluateTickets flat mode handles leading-zero ticket lookup', () => {
  const prizeMap = new Map([[7849, 100]]);
  const res = evaluateTickets(DEFAULT_LOSE.lose, {
    mode: 'flat',
    prizePerDecimoByInt: prizeMap,
  });
  const t = res.tickets.find((item) => item.nummer === '07849');
  assert.ok(t);
  assert.equal(t.payoutEur, 100);
  assert.equal(res.totals.payoutEur, 100);
});
