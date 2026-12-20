/**
 * Escalating Web Audio API alarm & celebratory fanfare synthesizer ("Radau").
 * Zero external audio files required; supports explicit or click-driven user unlock.
 *
 * Escalation tiers:
 *  - reintegro (20 EUR):       Subtle, pleasant double coin chime (plays cleanly twice)
 *  - pedrea (100 EUR):         Bright upbeat 4-note glockenspiel jingle
 *  - quinto (6,000 EUR):       Celebratory brass fanfare + chime
 *  - cuarto (20,000 EUR):      Richer harmonized brass fanfare + bright bells
 *  - tercero (50,000 EUR):     Grand multi-chord brass fanfare + high shimmer bells
 *  - segundo (125,000 EUR):    Urgent siren sweep + grand orchestral fanfare + sparkle cascade
 *  - gordo (400,000+ EUR):     Full-blown Radau: dual joy-siren + thunderous brass + bass hit + bell shower
 */

export function resolveAlarmTier(maxTicketPayoutEur) {
  if (maxTicketPayoutEur >= 400_000) return 'gordo';
  if (maxTicketPayoutEur >= 125_000) return 'segundo';
  if (maxTicketPayoutEur >= 50_000) return 'tercero';
  if (maxTicketPayoutEur >= 20_000) return 'cuarto';
  if (maxTicketPayoutEur >= 1_000) return 'quinto';
  if (maxTicketPayoutEur >= 100) return 'pedrea';
  return 'reintegro';
}

export class WinAlarmAudio {
  constructor() {
    this.ctx = null;
    this.loopTimer = null;
    this.autoStopTimer = null;
    this.isPlaying = false;
    this.lastDrawTickAt = 0;
    this.drawTickCooldownMs = 4000;
  }

  ensureContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  isUnlocked() {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  primeIosAudio(ctx) {
    // Playing a 1-sample silent buffer synchronously inside a touch/click handler
    // reliably wakes iOS Safari's Web Audio hardware output before async fetches.
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      // ignore if browser disallows priming before resume
    }
  }

  async unlock({ silent = false } = {}) {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    this.primeIosAudio(ctx);

    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    if (ctx.state === 'running') {
      if (!silent) {
        this.playTone(ctx, 587.33, ctx.currentTime, 0.09, 'triangle', 0.14);
        this.playTone(ctx, 880.0, ctx.currentTime + 0.09, 0.14, 'triangle', 0.16);
      }
      return true;
    }
    return false;
  }

  playTone(ctx, freq, startTime, duration, type = 'sawtooth', peakGain = 0.22) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  playSiren(ctx, startTime, duration, startFreq, peakFreq, endFreq, gainLevel = 0.24) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.linearRampToValueAtTime(peakFreq, startTime + duration * 0.5);
    osc.frequency.linearRampToValueAtTime(endFreq, startTime + duration);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.04);
  }

  /**
   * Subtle, warm, non-intrusive marimba/woodblock "blip" (~150ms, low gain)
   * when new draw numbers arrive without a win on the user's tickets.
   */
  playDrawTick({ force = false } = {}) {
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return false;
    if (!force && this.isPlaying) return false;

    const nowMs = Date.now();
    if (!force && nowMs - this.lastDrawTickAt < this.drawTickCooldownMs) {
      return false;
    }
    this.lastDrawTickAt = nowMs;

    const t = ctx.currentTime + 0.01;
    // Soft warm marimba fundamental (G4 = 392 Hz, ~140ms)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(392.0, t);
    osc1.frequency.exponentialRampToValueAtTime(386.0, t + 0.14);

    gain1.gain.setValueAtTime(0.0001, t);
    gain1.gain.linearRampToValueAtTime(0.095, t + 0.012);
    gain1.gain.exponentialRampToValueAtTime(0.0001, t + 0.145);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(t);
    osc1.stop(t + 0.16);

    // Subtle woody overtone (D5 = 587.33 Hz, very quiet & brief)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(587.33, t + 0.01);

    gain2.gain.setValueAtTime(0.0001, t + 0.01);
    gain2.gain.linearRampToValueAtTime(0.028, t + 0.02);
    gain2.gain.exponentialRampToValueAtTime(0.0001, t + 0.095);

    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(t + 0.01);
    osc2.stop(t + 0.11);

    return true;
  }

  playTierBurst(tier = 'pedrea') {
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return false;
    const now = ctx.currentTime + 0.02;

    if (tier === 'reintegro') {
      // Subtle pleasant coin chime
      this.playTone(ctx, 523.25, now, 0.22, 'sine', 0.14);
      this.playTone(ctx, 783.99, now + 0.16, 0.34, 'triangle', 0.15);
      this.playTone(ctx, 1046.5, now + 0.32, 0.38, 'sine', 0.12);
      return true;
    }

    if (tier === 'pedrea') {
      // Cheerful upbeat 4-note glockenspiel jingle
      const notes = [
        [523.25, 0.0, 0.16],
        [659.25, 0.13, 0.16],
        [783.99, 0.26, 0.18],
        [1046.5, 0.42, 0.45],
      ];
      for (const [f, off, d] of notes) {
        this.playTone(ctx, f, now + off, d, 'triangle', 0.2);
        this.playTone(ctx, f * 2, now + off, d * 0.7, 'sine', 0.09);
      }
      return true;
    }

    if (tier === 'quinto') {
      // Celebratory trumpet fanfare (5. Preis - 6,000 EUR)
      const notes = [
        [523.25, 0.0, 0.15],
        [659.25, 0.15, 0.15],
        [783.99, 0.3, 0.16],
        [1046.5, 0.48, 0.45],
        [1318.51, 0.48, 0.45],
      ];
      for (const [f, off, d] of notes) {
        this.playTone(ctx, f, now + off, d, 'sawtooth', 0.17);
        this.playTone(ctx, f * 2, now + off, d * 0.75, 'triangle', 0.09);
      }
      this.playTone(ctx, 1567.98, now + 0.96, 0.35, 'sine', 0.14);
      return true;
    }

    if (tier === 'cuarto') {
      // Richer harmonized brass fanfare (4. Preis - 20,000 EUR)
      const notes = [
        [392.0, 0.0, 0.13],
        [523.25, 0.13, 0.14],
        [659.25, 0.27, 0.15],
        [783.99, 0.42, 0.18],
        [1046.5, 0.62, 0.55],
        [1318.51, 0.62, 0.55],
        [1567.98, 0.62, 0.55],
      ];
      for (const [f, off, d] of notes) {
        this.playTone(ctx, f, now + off, d, 'sawtooth', 0.19);
        this.playTone(ctx, f * 2, now + off, d * 0.8, 'triangle', 0.1);
      }
      [1567.98, 2093.0].forEach((f, i) => {
        this.playTone(ctx, f, now + 1.2 + i * 0.11, 0.35, 'sine', 0.15);
      });
      return true;
    }

    if (tier === 'tercero') {
      // Grand multi-phrase brass fanfare + bright chime cascade (3. Preis - 50,000 EUR)
      const notes = [
        [523.25, 0.0, 0.14],
        [659.25, 0.14, 0.14],
        [783.99, 0.28, 0.14],
        [1046.5, 0.44, 0.32],
        [783.99, 0.8, 0.14],
        [1046.5, 0.96, 0.62],
        [1318.51, 0.96, 0.62],
        [1567.98, 0.96, 0.62],
      ];
      // Warm bass support
      this.playTone(ctx, 130.81, now + 0.44, 0.35, 'triangle', 0.22);
      this.playTone(ctx, 130.81, now + 0.96, 0.65, 'triangle', 0.25);
      for (const [f, off, d] of notes) {
        this.playTone(ctx, f, now + off, d, 'sawtooth', 0.21);
        this.playTone(ctx, f * 2, now + off, d * 0.8, 'triangle', 0.11);
      }
      [1567.98, 2093.0, 2637.02].forEach((f, i) => {
        this.playTone(ctx, f, now + 1.62 + i * 0.09, 0.36, 'sine', 0.16);
      });
      return true;
    }

    if (tier === 'segundo') {
      // Urgent attention siren + grand brass fanfare + sparkle bells (2. Preis - 125,000 EUR)
      this.playSiren(ctx, now, 0.48, 620, 1240, 880, 0.24);
      const notes = [
        [523.25, 0.52, 0.15],
        [659.25, 0.67, 0.15],
        [783.99, 0.82, 0.15],
        [1046.5, 0.98, 0.34],
        [783.99, 1.36, 0.14],
        [1046.5, 1.52, 0.62],
        [1318.51, 1.52, 0.62],
        [1567.98, 1.52, 0.62],
      ];
      this.playTone(ctx, 130.81, now + 0.98, 0.38, 'triangle', 0.26);
      this.playTone(ctx, 130.81, now + 1.52, 0.68, 'sawtooth', 0.18);
      for (const [f, off, d] of notes) {
        this.playTone(ctx, f, now + off, d, 'sawtooth', 0.23);
        this.playTone(ctx, f * 2, now + off, d * 0.8, 'triangle', 0.12);
      }
      [1567.98, 2093.0, 2637.02, 3135.96].forEach((f, i) => {
        this.playTone(ctx, f, now + 2.16 + i * 0.08, 0.34, 'sine', 0.17);
      });
      return true;
    }

    // EL GORDO (400,000+ EUR): FULL-BLOWN RADAU!
    this.playSiren(ctx, now, 0.36, 580, 1380, 920, 0.28);
    this.playSiren(ctx, now + 0.38, 0.36, 740, 1620, 1046.5, 0.28);

    const gordoNotes = [
      [523.25, 0.78, 0.14],
      [659.25, 0.92, 0.14],
      [783.99, 1.06, 0.14],
      [1046.5, 1.2, 0.28],
      [783.99, 1.5, 0.12],
      [1046.5, 1.64, 0.16],
      [1318.51, 1.8, 0.16],
      // Massive triumphant chord (C6 + E6 + G6 + D7)
      [1046.5, 1.98, 0.78],
      [1318.51, 1.98, 0.78],
      [1567.98, 1.98, 0.78],
      [2093.0, 1.98, 0.78],
    ];
    // Punchy sub-bass brass hits
    this.playTone(ctx, 130.81, now + 1.2, 0.3, 'sawtooth', 0.22);
    this.playTone(ctx, 130.81, now + 1.98, 0.8, 'sawtooth', 0.25);
    this.playTone(ctx, 65.41, now + 1.98, 0.8, 'triangle', 0.3);

    for (const [f, off, d] of gordoNotes) {
      this.playTone(ctx, f, now + off, d, 'sawtooth', 0.24);
      this.playTone(ctx, f * 2, now + off, d * 0.85, 'triangle', 0.12);
    }

    // Rapid champagne bell cascade
    [1567.98, 2093.0, 2637.02, 3135.96, 2637.02, 3135.96].forEach((f, i) => {
      this.playTone(ctx, f, now + 2.25 + i * 0.08, 0.36, 'sine', 0.18);
    });
    return true;
  }

  async startLoop({ tier = 'pedrea', maxDurationMs } = {}) {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    if (ctx.state !== 'running') return false;

    const timingByTier = {
      reintegro: { periodMs: 3_600, defaultMaxMs: 12_000 },
      pedrea: { periodMs: 3_400, defaultMaxMs: 24_000 },
      quinto: { periodMs: 3_200, defaultMaxMs: 45_000 },
      cuarto: { periodMs: 3_200, defaultMaxMs: 60_000 },
      tercero: { periodMs: 3_100, defaultMaxMs: 75_000 },
      segundo: { periodMs: 3_000, defaultMaxMs: 90_000 },
      gordo: { periodMs: 3_100, defaultMaxMs: 120_000 },
    };

    const { periodMs, defaultMaxMs } = timingByTier[tier] || timingByTier.pedrea;

    this.isPlaying = true;
    this.playTierBurst(tier);

    this.loopTimer = setInterval(() => {
      if (!this.isPlaying) return;
      this.playTierBurst(tier);
    }, periodMs);

    this.autoStopTimer = setTimeout(() => {
      this.stop();
    }, maxDurationMs ?? defaultMaxMs);

    return true;
  }

  stop() {
    this.isPlaying = false;
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.autoStopTimer) {
      clearTimeout(this.autoStopTimer);
      this.autoStopTimer = null;
    }
  }
}
