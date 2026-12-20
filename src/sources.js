import { DECIMO_PRICE_EUR, SERIE_PRICE_EUR, normalizeTicketNumber } from './prizes.js';

export const RTVE_PRIMEROS_URL =
  'https://navidad.europapress.es/rtve/loteria-navidad/primeros.js';
export const RTVE_PEDREA_URL =
  'https://navidad.europapress.es/rtve/loteria-navidad/pedrea.js';
export const ELMUNDO_NAVIDAD_URL = 'https://e00-loterias.uecdn.es/navidad.json';
export const VOCENTO_BASE_URL = 'https://api-lottery.vocento.com';

const DEFAULT_TIMEOUT_MS = 8_000;
const USER_AGENT = 'ElGordoLiveTracker/1.0 (private self-hosted)';

function parseJsArrayAssignment(jsText, varName) {
  const re = new RegExp(`var\\s+${varName}\\s*=\\s*(\\[[\\s\\S]*?\\])\\s*;?`);
  const match = jsText.match(re);
  if (!match) {
    throw new Error(`Feld "${varName}" nicht in Antwort gefunden`);
  }
  const parsed = JSON.parse(match[1]);
  if (!Array.isArray(parsed)) {
    throw new Error(`Feld "${varName}" ist kein Array`);
  }
  return parsed;
}

function parseJsStringAssignment(jsText, varName) {
  const re = new RegExp(`var\\s+${varName}\\s*=\\s*"([^"]*)"`);
  const match = jsText.match(re);
  return match ? match[1] : null;
}

function toNullableTicketInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number.parseInt(String(value).trim(), 10);
  if (!Number.isInteger(n) || n < 0 || n > 99_999) return null;
  return n;
}

export function parseRtvePrimerosJs(jsText) {
  const raw = parseJsArrayAssignment(jsText, 'primeros');
  const primeros = Array.from({ length: 13 }, (_, idx) => toNullableTicketInt(raw[idx]));
  const updatedAt = parseJsStringAssignment(jsText, 'primerosActualizacion');
  return { primeros, updatedAt };
}

export function parseRtvePedreaJs(jsText) {
  const raw = parseJsArrayAssignment(jsText, 'pedrea');
  const pedreaNumbers = [];
  for (const item of raw) {
    const num = toNullableTicketInt(item);
    if (num !== null) pedreaNumbers.push(num);
  }
  const updatedAt = parseJsStringAssignment(jsText, 'pedreaActualizacion');
  return { pedreaNumbers, pedreaSet: new Set(pedreaNumbers), updatedAt };
}

export function parseElMundoJson(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Ungueltiges El Mundo JSON');
  }
  const estado = Number.parseInt(String(data.estado ?? 0), 10);
  const safeEstado = Number.isFinite(estado) ? estado : 0;
  const prizePerDecimoByInt = new Map();

  if (data.premios && !Array.isArray(data.premios) && typeof data.premios === 'object') {
    for (const [key, rawSerieEur] of Object.entries(data.premios)) {
      const num = Number.parseInt(key, 10);
      const serieEur = Number(rawSerieEur);
      if (Number.isInteger(num) && num >= 0 && num <= 99_999 && Number.isFinite(serieEur) && serieEur > 0) {
        const perDecimo = (serieEur * DECIMO_PRICE_EUR) / SERIE_PRICE_EUR;
        prizePerDecimoByInt.set(num, Math.round(perDecimo * 100) / 100);
      }
    }
  }

  let drawStatus = 'not_started';
  if (safeEstado >= 2) {
    drawStatus = 'provisional_complete';
  } else if (safeEstado === 1 || prizePerDecimoByInt.size > 0) {
    drawStatus = 'in_progress';
  }

  return {
    estado: safeEstado,
    drawStatus,
    prizeCount: prizePerDecimoByInt.size,
    prizePerDecimoByInt,
  };
}

export function deriveRtveDrawStatus(primeros, pedreaCount) {
  const majorDrawn = primeros.filter((n) => n !== null).length;
  if (majorDrawn === 0 && pedreaCount === 0) {
    return 'not_started';
  }
  if (majorDrawn === 13 && pedreaCount >= 1700) {
    return 'provisional_complete';
  }
  return 'in_progress';
}

export class SourceClient {
  constructor({ fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.etagCache = new Map();
  }

  async fetchTextWithEtag(url) {
    const cached = this.etagCache.get(url);
    const headers = {
      'User-Agent': USER_AGENT,
      Accept: '*/*',
    };
    if (cached?.etag) {
      headers['If-None-Match'] = cached.etag;
    }

    const res = await this.fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (res.status === 304 && cached) {
      return { text: cached.text, notModified: true, etag: cached.etag };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} von ${url}`);
    }
    const text = await res.text();
    const etag = res.headers.get('etag');
    if (etag) {
      this.etagCache.set(url, { etag, text });
    }
    return { text, notModified: false, etag };
  }

  async fetchRtve() {
    const started = Date.now();
    const [primerosRes, pedreaRes] = await Promise.all([
      this.fetchTextWithEtag(RTVE_PRIMEROS_URL),
      this.fetchTextWithEtag(RTVE_PEDREA_URL),
    ]);

    const { primeros, updatedAt: primerosUpdatedAt } = parseRtvePrimerosJs(primerosRes.text);
    const { pedreaNumbers, pedreaSet, updatedAt: pedreaUpdatedAt } = parseRtvePedreaJs(pedreaRes.text);
    const drawStatus = deriveRtveDrawStatus(primeros, pedreaNumbers.length);

    return {
      sourceId: 'rtve',
      sourceName: 'RTVE / Europa Press CDN',
      mode: 'structured',
      primeros,
      pedreaCount: pedreaNumbers.length,
      pedreaSet,
      drawStatus,
      feedUpdatedAt: [primerosUpdatedAt, pedreaUpdatedAt]
        .filter((v) => v && !v.startsWith('0001-01-01'))
        .sort()
        .pop() || null,
      notModified: primerosRes.notModified && pedreaRes.notModified,
      latencyMs: Date.now() - started,
    };
  }

  async fetchElMundo() {
    const started = Date.now();
    const res = await this.fetchImpl(ELMUNDO_NAVIDAD_URL, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} von ${ELMUNDO_NAVIDAD_URL}`);
    }
    const json = await res.json();
    const parsed = parseElMundoJson(json);

    return {
      sourceId: 'elmundo',
      sourceName: 'El Mundo CDN (Fallback)',
      mode: 'flat',
      primeros: Array(13).fill(null),
      pedreaCount: parsed.prizeCount,
      prizePerDecimoByInt: parsed.prizePerDecimoByInt,
      drawStatus: parsed.drawStatus,
      feedUpdatedAt: null,
      notModified: false,
      latencyMs: Date.now() - started,
    };
  }

  async fetchVocentoNumber(ticketNumber, year = 2026) {
    const { padded } = normalizeTicketNumber(ticketNumber);
    const url = `${VOCENTO_BASE_URL}/lotteries/1/year/${year}/numbers/${padded}/prize?amount=20`;
    const res = await this.fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} von Vocento fuer ${padded}`);
    }
    const json = await res.json();
    const prize = Number(json?.prize ?? 0);
    return {
      nummer: padded,
      year: Number(json?.year ?? year),
      prizePerDecimo: Number.isFinite(prize) ? prize : 0,
    };
  }

  async fetchVocentoBatch(tickets, year = 2026) {
    const started = Date.now();
    const prizePerDecimoByInt = new Map();
    const chunkSize = 5;

    for (let i = 0; i < tickets.length; i += chunkSize) {
      const slice = tickets.slice(i, i + chunkSize);
      const batchResults = await Promise.all(
        slice.map((t) => this.fetchVocentoNumber(t.nummer, year))
      );
      for (const item of batchResults) {
        const { int } = normalizeTicketNumber(item.nummer);
        if (item.prizePerDecimo > 0) {
          prizePerDecimoByInt.set(int, item.prizePerDecimo);
        }
      }
    }

    return {
      sourceId: 'vocento',
      sourceName: `ABC / Vocento API (${year})`,
      mode: 'flat',
      primeros: Array(13).fill(null),
      pedreaCount: prizePerDecimoByInt.size,
      prizePerDecimoByInt,
      drawStatus: prizePerDecimoByInt.size > 0 ? 'in_progress' : 'not_started',
      feedUpdatedAt: null,
      notModified: false,
      latencyMs: Date.now() - started,
    };
  }
}
