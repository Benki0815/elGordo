import { EventEmitter } from 'node:events';
import { REAL_2025_PRIMEROS } from './defaults.js';
import { MAJOR_PRIZE_META, evaluateTickets, formatTicketNumber, normalizeTicketNumber } from './prizes.js';
import { evaluateSchedule, formatInTimeZone } from './scheduler.js';
import { SourceClient } from './sources.js';

const DRAW_STATUS_LABELS = {
  not_started: 'Warte auf Ziehung',
  in_progress: 'Ziehung läuft (live)',
  provisional_complete: 'Ziehung vorläufig beendet',
  official: 'Offiziell bestätigt',
};

const VOCENTO_CROSSCHECK_TTL_MS = 30_000;

export class LotteryPoller extends EventEmitter {
  constructor({ store, sourceClient = new SourceClient(), nowFn = () => new Date() }) {
    super();
    this.store = store;
    this.sourceClient = sourceClient;
    this.nowFn = nowFn;

    this.config = this.store.loadConfig();
    this.loseData = this.store.loadLose();
    this.timer = null;
    this.isPolling = false;
    this.pollCount = 0;

    // Simulation state: null | { type: '2025' | 'tier' | 'test_win', tier?: string, nonce: number, stage?: number, label: string }
    this.simulation = null;
    this.simulationNonce = 0;
    this.vocentoCache = new Map(); // ticketPadded -> { checkedAt, prizePerDecimo, status }

    this.lastPollAt = null;
    this.lastSuccessAt = null;
    this.lastError = null;
    this.activeSource = null;
    this.sourceHealth = {
      rtve: { ok: null, lastError: null, latencyMs: null },
      elmundo: { ok: null, lastError: null, latencyMs: null },
      vocento: { ok: null, lastError: null, latencyMs: null },
    };
    this.drawStatus = 'not_started';
    this.feedUpdatedAt = null;
    this.primeros = Array(13).fill(null);
    this.pedreaCount = 0;
    this.evaluation = evaluateTickets(this.loseData.lose, {
      mode: 'structured',
      primeros: this.primeros,
      pedreaSet: new Set(),
    });
  }

  start() {
    this.stop();
    const schedule = evaluateSchedule(this.config, this.nowFn());
    if (schedule.shouldPoll && !this.simulation) {
      void this.pollNow({ trigger: 'startup' });
    }
    // Check scheduler every 1 second so transitions at exact HH:MM trigger promptly,
    // while actual network polls obey config.intervalSeconds.
    this.timer = setInterval(() => {
      void this.tick();
    }, 1_000);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick() {
    if (this.simulation || this.isPolling) return;
    const now = this.nowFn();
    const schedule = evaluateSchedule(this.config, now);
    if (!schedule.shouldPoll) return;

    const elapsedMs = this.lastPollAt ? now.getTime() - this.lastPollAt.getTime() : Infinity;
    if (elapsedMs >= this.config.intervalSeconds * 1_000) {
      await this.pollNow({ trigger: 'scheduled' });
    }
  }

  updateConfig(patch) {
    const merged = {
      ...this.config,
      ...patch,
      scheduler: {
        ...this.config.scheduler,
        ...(patch?.scheduler || {}),
      },
    };
    this.config = this.store.saveConfig(merged);
    this.emitState();

    // If switched to manual_on or auto inside active window, poll immediately
    const schedule = evaluateSchedule(this.config, this.nowFn());
    if (schedule.shouldPoll && !this.simulation && !this.isPolling) {
      void this.pollNow({ trigger: 'config_change' });
    }
    return this.config;
  }

  async pollNow({ trigger = 'manual', forceCrossCheck = false } = {}) {
    if (this.simulation) {
      return this.getSnapshot();
    }
    if (this.isPolling) {
      return this.getSnapshot();
    }
    this.isPolling = true;
    const now = this.nowFn();
    this.lastPollAt = now;
    this.pollCount += 1;
    let drawResult = null;
    const errors = [];

    try {
      // 1. Primary: RTVE / Europa Press CDN
      try {
        drawResult = await this.sourceClient.fetchRtve();
        this.sourceHealth.rtve = { ok: true, lastError: null, latencyMs: drawResult.latencyMs };
      } catch (err) {
        this.sourceHealth.rtve = { ok: false, lastError: err.message, latencyMs: null };
        errors.push(`RTVE: ${err.message}`);
      }

      // 2. Fallback #1: El Mundo CDN
      if (!drawResult) {
        try {
          drawResult = await this.sourceClient.fetchElMundo();
          this.sourceHealth.elmundo = { ok: true, lastError: null, latencyMs: drawResult.latencyMs };
        } catch (err) {
          this.sourceHealth.elmundo = { ok: false, lastError: err.message, latencyMs: null };
          errors.push(`El Mundo: ${err.message}`);
        }
      }

      // 3. Fallback #2: ABC / Vocento per-ticket REST API
      if (!drawResult) {
        try {
          drawResult = await this.sourceClient.fetchVocentoBatch(
            this.loseData.lose,
            this.loseData.jahr
          );
          this.sourceHealth.vocento = { ok: true, lastError: null, latencyMs: drawResult.latencyMs };
        } catch (err) {
          this.sourceHealth.vocento = { ok: false, lastError: err.message, latencyMs: null };
          errors.push(`Vocento: ${err.message}`);
        }
      }

      if (!drawResult) {
        this.lastError = errors.join(' | ');
        this.emitState();
        return this.getSnapshot();
      }

      this.activeSource = {
        id: drawResult.sourceId,
        name: drawResult.sourceName,
        latencyMs: drawResult.latencyMs,
        notModified: drawResult.notModified,
        fallbackUsed: drawResult.sourceId !== 'rtve',
        trigger,
      };
      this.drawStatus = drawResult.drawStatus;
      this.feedUpdatedAt = drawResult.feedUpdatedAt;
      if (drawResult.mode === 'structured') {
        this.primeros = drawResult.primeros;
      }
      this.pedreaCount = drawResult.pedreaCount;
      this.evaluation = evaluateTickets(this.loseData.lose, drawResult);
      this.lastSuccessAt = this.nowFn();
      this.lastError = errors.length > 0 ? errors.join(' | ') : null;

      // Cross-check winning tickets (or all on explicit forceCrossCheck) via ABC/Vocento
      if (
        drawResult.sourceId !== 'vocento' &&
        (forceCrossCheck || (this.config.crossCheckVocento && this.evaluation.totals.winningCount > 0))
      ) {
        await this.crossCheckTicketsWithVocento({
          year: this.loseData.jahr,
          allTickets: forceCrossCheck,
        });
      }

      this.emitState();
      return this.getSnapshot();
    } finally {
      this.isPolling = false;
    }
  }

  async crossCheckTicketsWithVocento({ year = this.loseData.jahr, allTickets = false } = {}) {
    const targets = allTickets
      ? this.evaluation.tickets
      : this.evaluation.tickets.filter((t) => t.isWinner);
    if (targets.length === 0) return;

    const nowMs = this.nowFn().getTime();
    const started = Date.now();
    let anyOk = false;
    let lastErr = null;

    await Promise.all(
      targets.map(async (ticket) => {
        const cacheKey = `${year}:${ticket.nummer}`;
        const cached = this.vocentoCache.get(cacheKey);
        if (!allTickets && cached && nowMs - cached.checkedAt < VOCENTO_CROSSCHECK_TTL_MS) {
          ticket.verification = buildVerificationObject(ticket.perDecimoEur, cached.prizePerDecimo);
          anyOk = true;
          return;
        }
        try {
          const res = await this.sourceClient.fetchVocentoNumber(ticket.nummer, year);
          this.vocentoCache.set(cacheKey, {
            checkedAt: nowMs,
            prizePerDecimo: res.prizePerDecimo,
          });
          ticket.verification = buildVerificationObject(ticket.perDecimoEur, res.prizePerDecimo);
          anyOk = true;
        } catch (err) {
          lastErr = err.message;
          ticket.verification = {
            status: 'unavailable',
            source: 'ABC / Vocento',
            prizePerDecimo: null,
            note: err.message,
          };
        }
      })
    );

    this.sourceHealth.vocento = {
      ok: anyOk,
      lastError: anyOk ? null : lastErr,
      latencyMs: anyOk ? Date.now() - started : null,
    };
  }

  /**
   * Simulation modes so the user can test UI, leading-zero matching, and escalating alarms before Dec 22.
   *  - '2025': Real 2025 El Gordo major prizes (+ live Vocento 2025 cross-check)
   *            Hits user's real tickets 32272 (20 EUR Reintegro) and 70693 (100 EUR 2 Endziffern 3. Preis).
   *  - 'tier': Dedicated simulation for each prize tier on a chosen ticket (default: leading-zero 07849):
   *            reintegro (20 EUR), pedrea (100 EUR), quinto (6,000 EUR), cuarto (20,000 EUR),
   *            tercero (50,000 EUR), segundo (125,000 EUR), gordo (400,000 EUR).
   *  - 'test_win': Backwards-compatible progressive 2-stage test win (Pedrea -> El Gordo).
   */
  async startSimulation(type = '2025', options = {}) {
    const now = this.nowFn();
    this.lastPollAt = now;
    this.lastSuccessAt = now;
    this.lastError = null;
    this.simulationNonce += 1;
    const nonce = this.simulationNonce;

    if (type === '2025') {
      this.simulation = {
        type: '2025',
        tier: '2025',
        nonce,
        stage: 1,
        label: 'Simulation: Echte Ziehung 2025 (El Gordo 79432)',
      };
      this.primeros = [...REAL_2025_PRIMEROS];
      this.pedreaCount = 1794;
      this.drawStatus = 'official';
      this.feedUpdatedAt = '2025-12-22T13:45:00+01:00';
      this.activeSource = {
        id: 'simulation_2025',
        name: 'Simulation (Echte 2025er Ergebnisse)',
        latencyMs: 0,
        notModified: false,
        fallbackUsed: false,
        trigger: 'simulation',
      };
      this.evaluation = evaluateTickets(this.loseData.lose, {
        mode: 'structured',
        primeros: this.primeros,
        pedreaSet: new Set(),
      });
      // Also live cross-check against Vocento 2025 API if reachable!
      await this.crossCheckTicketsWithVocento({ year: 2025, allTickets: false });
      this.emitState();
      return this.getSnapshot();
    }

    if (type === 'tier') {
      const tier = String(options?.tier || 'pedrea').toLowerCase();
      const defaultTicket =
        this.loseData.lose.find((t) => t.nummer.startsWith('0'))?.nummer ||
        this.loseData.lose[0]?.nummer ||
        '07849';
      const targetNorm = normalizeTicketNumber(options?.ticket || defaultTicket);
      const targetInt = targetNorm.int;
      const allTicketInts = this.loseData.lose.map((t) => normalizeTicketNumber(t.nummer).int);

      const tierConfig = buildTierDraw(tier, targetInt, targetNorm.padded, allTicketInts);
      this.simulation = {
        type: 'tier',
        tier,
        ticket: targetNorm.padded,
        nonce,
        label: tierConfig.label,
      };
      this.primeros = tierConfig.primeros;
      this.pedreaCount = tierConfig.pedreaCount;
      this.drawStatus = 'in_progress';
      this.feedUpdatedAt = now.toISOString();
      this.activeSource = {
        id: `simulation_tier_${tier}`,
        name: `Simulation (${tierConfig.shortName})`,
        latencyMs: 0,
        notModified: false,
        fallbackUsed: false,
        trigger: 'simulation',
      };
      this.evaluation = evaluateTickets(this.loseData.lose, {
        mode: 'structured',
        primeros: this.primeros,
        pedreaSet: tierConfig.pedreaSet,
      });
      this.emitState();
      return this.getSnapshot();
    }

    // Progressive test_win simulation: stage 1 -> stage 2
    const nextStage = this.simulation?.type === 'test_win' && this.simulation.stage === 1 ? 2 : 1;
    const firstTicket = normalizeTicketNumber(this.loseData.lose[0]?.nummer || '43351').int;
    const leadingZeroTicket = normalizeTicketNumber(
      this.loseData.lose.find((t) => t.nummer.startsWith('0'))?.nummer || '07849'
    ).int;

    if (nextStage === 1) {
      this.simulation = {
        type: 'test_win',
        tier: 'pedrea',
        nonce,
        stage: 1,
        label: `Test-Gewinn Stufe 1: Pedrea (100 €) auf Los ${formatTicketNumber(leadingZeroTicket)}`,
      };
      this.primeros = [
        null, null, null, null, null,
        23112, 60649, null, null, null, null, null, null,
      ];
      const pedreaSet = new Set([leadingZeroTicket, 11111, 22222, 55555]);
      this.pedreaCount = 412;
      this.drawStatus = 'in_progress';
      this.feedUpdatedAt = now.toISOString();
      this.activeSource = {
        id: 'simulation_test_win',
        name: 'Simulation (Test-Gewinn Stufe 1)',
        latencyMs: 0,
        notModified: false,
        fallbackUsed: false,
        trigger: 'simulation',
      };
      this.evaluation = evaluateTickets(this.loseData.lose, {
        mode: 'structured',
        primeros: this.primeros,
        pedreaSet,
      });
    } else {
      this.simulation = {
        type: 'test_win',
        tier: 'gordo',
        nonce,
        stage: 2,
        label: `Test-Gewinn Stufe 2 (Upgrade!): El Gordo (400.000 €) auf Los ${formatTicketNumber(firstTicket)}!`,
      };
      this.primeros = [
        firstTicket, // El Gordo!
        70048,
        90693,
        78477,
        25508,
        23112,
        60649,
        77715,
        25412,
        61366,
        94273,
        41716,
        18669,
      ];
      const pedreaSet = new Set([leadingZeroTicket, 11111, 22222, 55555]);
      this.pedreaCount = 1794;
      this.drawStatus = 'provisional_complete';
      this.feedUpdatedAt = now.toISOString();
      this.activeSource = {
        id: 'simulation_test_win',
        name: 'Simulation (Test-Gewinn Stufe 2 — El Gordo!)',
        latencyMs: 0,
        notModified: false,
        fallbackUsed: false,
        trigger: 'simulation',
      };
      this.evaluation = evaluateTickets(this.loseData.lose, {
        mode: 'structured',
        primeros: this.primeros,
        pedreaSet,
      });
    }

    this.emitState();
    return this.getSnapshot();
  }

  async stopSimulation() {
    this.simulation = null;
    this.primeros = Array(13).fill(null);
    this.pedreaCount = 0;
    this.drawStatus = 'not_started';
    this.feedUpdatedAt = null;
    this.activeSource = null;
    this.evaluation = evaluateTickets(this.loseData.lose, {
      mode: 'structured',
      primeros: this.primeros,
      pedreaSet: new Set(),
    });
    this.emitState();
    // Immediately refresh live state so user sees real 2026 data again
    return this.pollNow({ trigger: 'exit_simulation' });
  }

  getSnapshot() {
    const now = this.nowFn();
    const tz = this.config.scheduler.timezone || 'Europe/Berlin';
    const schedule = evaluateSchedule(this.config, now);

    const majorPrizes = MAJOR_PRIZE_META.map((meta) => ({
      ...meta,
      nummer: formatTicketNumber(this.primeros[meta.index]),
    }));

    return {
      meta: {
        spiel: this.loseData.spiel,
        jahr: this.loseData.jahr,
      },
      config: this.config,
      schedule,
      simulation: this.simulation,
      draw: {
        status: this.drawStatus,
        statusLabel: DRAW_STATUS_LABELS[this.drawStatus] || this.drawStatus,
        majorDrawnCount: this.primeros.filter((n) => n !== null).length,
        majorTotalCount: 13,
        pedreaCount: this.pedreaCount,
        feedUpdatedAt: this.feedUpdatedAt,
        majorPrizes,
      },
      polling: {
        isPolling: this.isPolling,
        pollCount: this.pollCount,
        lastPollAt: this.lastPollAt ? this.lastPollAt.toISOString() : null,
        lastPollFormatted: this.lastPollAt ? formatInTimeZone(this.lastPollAt, tz) : null,
        lastSuccessAt: this.lastSuccessAt ? this.lastSuccessAt.toISOString() : null,
        lastError: this.lastError,
        activeSource: this.activeSource,
        sourceHealth: this.sourceHealth,
      },
      tickets: this.evaluation.tickets,
      totals: this.evaluation.totals,
    };
  }

  emitState() {
    this.emit('state', this.getSnapshot());
  }
}

function buildVerificationObject(primaryPerDecimo, vocentoPerDecimo) {
  if (Math.abs(primaryPerDecimo - vocentoPerDecimo) < 0.01) {
    return {
      status: 'confirmed',
      source: 'ABC / Vocento',
      prizePerDecimo: vocentoPerDecimo,
      note: 'Bestätigt durch 2. Quelle (ABC/Vocento)',
    };
  }
  if (vocentoPerDecimo === 0 && primaryPerDecimo > 0) {
    return {
      status: 'pending',
      source: 'ABC / Vocento',
      prizePerDecimo: vocentoPerDecimo,
      note: 'Vorläufig (ABC/Vocento noch 0 €)',
    };
  }
  return {
    status: 'mismatch',
    source: 'ABC / Vocento',
    prizePerDecimo: vocentoPerDecimo,
    note: `Abweichung: ABC/Vocento meldet ${vocentoPerDecimo} €`,
  };
}

/**
 * Picks a simulated El Gordo number that shares ONLY the last digit (Reintegro) with targetInt
 * and avoids colliding with any ticket's exact number, adjacency, centena, or last 2 digits.
 */
function pickCleanReintegroGordo(targetInt, allTicketInts) {
  const lastDigit = targetInt % 10;
  for (let step = 1; step < 999; step++) {
    const candidate = (step * 1010 + lastDigit) % 100_000;
    const collides = allTicketInts.some((t) => {
      if (t === candidate) return true;
      const prev = (candidate - 1 + 100_000) % 100_000;
      const next = (candidate + 1) % 100_000;
      if (t === prev || t === next) return true;
      if (Math.floor(t / 100) === Math.floor(candidate / 100)) return true;
      if (t % 100 === candidate % 100) return true;
      return false;
    });
    if (!collides) return candidate;
  }
  return (targetInt + 10_010) % 100_000;
}

function buildTierDraw(tier, targetInt, targetPadded, allTicketInts) {
  const emptyPrimeros = Array(13).fill(null);

  switch (tier) {
    case 'reintegro': {
      const gordo = pickCleanReintegroGordo(targetInt, allTicketInts);
      const primeros = [...emptyPrimeros];
      primeros[0] = gordo;
      return {
        shortName: 'Reintegro · 20 €',
        label: `Reintegro (20 €) auf Los ${targetPadded} (simulierter Gordo ${formatTicketNumber(gordo)})`,
        primeros,
        pedreaSet: new Set(),
        pedreaCount: 0,
      };
    }
    case 'pedrea':
      return {
        shortName: 'Pedrea · 100 €',
        label: `Pedrea (100 €) auf Los ${targetPadded}`,
        primeros: emptyPrimeros,
        pedreaSet: new Set([targetInt]),
        pedreaCount: 1,
      };
    case 'quinto': {
      const primeros = [...emptyPrimeros];
      primeros[5] = targetInt;
      return {
        shortName: '5. Preis · 6.000 €',
        label: `5. Preis / Quinto Premio (6.000 €) auf Los ${targetPadded}`,
        primeros,
        pedreaSet: new Set(),
        pedreaCount: 0,
      };
    }
    case 'cuarto': {
      const primeros = [...emptyPrimeros];
      primeros[3] = targetInt;
      return {
        shortName: '4. Preis · 20.000 €',
        label: `4. Preis / Cuarto Premio (20.000 €) auf Los ${targetPadded}`,
        primeros,
        pedreaSet: new Set(),
        pedreaCount: 0,
      };
    }
    case 'tercero': {
      const primeros = [...emptyPrimeros];
      primeros[2] = targetInt;
      return {
        shortName: '3. Preis · 50.000 €',
        label: `3. Preis / Tercer Premio (50.000 €) auf Los ${targetPadded}`,
        primeros,
        pedreaSet: new Set(),
        pedreaCount: 0,
      };
    }
    case 'segundo': {
      const primeros = [...emptyPrimeros];
      primeros[1] = targetInt;
      return {
        shortName: '2. Preis · 125.000 €',
        label: `2. Preis / Segundo Premio (125.000 €) auf Los ${targetPadded}`,
        primeros,
        pedreaSet: new Set(),
        pedreaCount: 0,
      };
    }
    case 'gordo': {
      const primeros = [...emptyPrimeros];
      primeros[0] = targetInt;
      return {
        shortName: 'El Gordo · 400.000 €',
        label: `EL GORDO — 1. Preis (400.000 €) auf Los ${targetPadded}!`,
        primeros,
        pedreaSet: new Set(),
        pedreaCount: 0,
      };
    }
    default:
      throw new Error(`Unbekannte Gewinnstufe: ${tier}`);
  }
}
