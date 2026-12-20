import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG, DEFAULT_LOSE } from './defaults.js';
import { normalizeTicketNumber } from './prizes.js';
import { validateSchedulerConfig } from './scheduler.js';

const VALID_MODES = new Set(['auto', 'manual_on', 'manual_off']);

export function sanitizeConfig(raw) {
  const merged = {
    mode: VALID_MODES.has(raw?.mode) ? raw.mode : DEFAULT_CONFIG.mode,
    intervalSeconds: clampInterval(raw?.intervalSeconds ?? DEFAULT_CONFIG.intervalSeconds),
    crossCheckVocento:
      typeof raw?.crossCheckVocento === 'boolean'
        ? raw.crossCheckVocento
        : DEFAULT_CONFIG.crossCheckVocento,
    scheduler: validateSchedulerConfig({
      ...DEFAULT_CONFIG.scheduler,
      ...(raw?.scheduler || {}),
    }),
  };
  return merged;
}

function clampInterval(val) {
  const n = Number.parseInt(String(val), 10);
  if (!Number.isFinite(n)) return DEFAULT_CONFIG.intervalSeconds;
  return Math.min(300, Math.max(10, n));
}

export function sanitizeLoseData(raw) {
  const source = raw && Array.isArray(raw.lose) ? raw : DEFAULT_LOSE;
  const lose = source.lose.map((item) => {
    const norm = normalizeTicketNumber(item.nummer);
    const anzahl = Math.max(1, Number.parseInt(String(item.anzahl ?? 1), 10) || 1);
    const preis_eur = Math.max(0.01, Number(item.preis_eur ?? 20) || 20);
    return {
      nummer: norm.padded,
      anzahl,
      preis_eur,
    };
  });
  const einsatz_gesamt_eur =
    Math.round(lose.reduce((sum, t) => sum + t.anzahl * t.preis_eur, 0) * 100) / 100;

  return {
    spiel: source.spiel || DEFAULT_LOSE.spiel,
    jahr: Number.parseInt(String(source.jahr ?? DEFAULT_LOSE.jahr), 10) || 2026,
    einsatz_gesamt_eur,
    lose,
  };
}

export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.configPath = path.join(dataDir, 'config.json');
    this.losePath = path.join(dataDir, 'lose.json');
    this.ensureDir();
  }

  ensureDir() {
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  loadConfig() {
    this.ensureDir();
    if (!fs.existsSync(this.configPath)) {
      const defaults = sanitizeConfig(DEFAULT_CONFIG);
      this.saveConfig(defaults);
      return defaults;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      return sanitizeConfig(parsed);
    } catch {
      const defaults = sanitizeConfig(DEFAULT_CONFIG);
      this.saveConfig(defaults);
      return defaults;
    }
  }

  saveConfig(nextConfig) {
    this.ensureDir();
    const clean = sanitizeConfig(nextConfig);
    const tmp = `${this.configPath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(clean, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, this.configPath);
    return clean;
  }

  loadLose() {
    this.ensureDir();
    if (!fs.existsSync(this.losePath)) {
      const defaults = sanitizeLoseData(DEFAULT_LOSE);
      fs.writeFileSync(this.losePath, `${JSON.stringify(defaults, null, 2)}\n`, 'utf8');
      return defaults;
    }
    const parsed = JSON.parse(fs.readFileSync(this.losePath, 'utf8'));
    return sanitizeLoseData(parsed);
  }
}
