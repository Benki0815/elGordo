/**
 * Loud Web Audio API alarm & celebratory fanfare synthesizer ("Radau").
 * Zero external audio files required; supports explicit user unlock for browser autoplay policy.
 */

export class WinAlarmAudio {
  constructor() {
    this.ctx = null;
    this.loopTimer = null;
    this.autoStopTimer = null;
    this.isPlaying = false;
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

  async unlock() {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // Play a short pleasant confirmation chime so the user knows sound works
    if (ctx.state === 'running') {
      this.playTone(ctx, 587.33, ctx.currentTime, 0.09, 'triangle', 0.16);
      this.playTone(ctx, 880.0, ctx.currentTime + 0.09, 0.14, 'triangle', 0.18);
      return true;
    }
    return false;
  }

  playTone(ctx, freq, startTime, duration, type = 'sawtooth', peakGain = 0.25) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  playFanfareBurst(isMajor = false) {
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return false;

    const now = ctx.currentTime + 0.02;

    // 1. Attention chime / siren sweep (unmistakable from another room)
    const siren = ctx.createOscillator();
    const sirenGain = ctx.createGain();
    siren.type = 'sawtooth';
    siren.frequency.setValueAtTime(660, now);
    siren.frequency.linearRampToValueAtTime(1180, now + 0.22);
    siren.frequency.linearRampToValueAtTime(880, now + 0.42);
    sirenGain.gain.setValueAtTime(0.0001, now);
    sirenGain.gain.linearRampToValueAtTime(isMajor ? 0.28 : 0.22, now + 0.03);
    sirenGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    siren.connect(sirenGain);
    sirenGain.connect(ctx.destination);
    siren.start(now);
    siren.stop(now + 0.5);

    // 2. Celebratory brassy trumpet fanfare (C5 - E5 - G5 - C6 ...)
    const notes = isMajor
      ? [
          [523.25, 0.5, 0.16],
          [659.25, 0.66, 0.16],
          [783.99, 0.82, 0.16],
          [1046.5, 0.98, 0.36],
          [783.99, 1.38, 0.14],
          [1046.5, 1.54, 0.55],
          [1318.51, 1.54, 0.55], // harmony chord
          [1567.98, 1.54, 0.55],
        ]
      : [
          [523.25, 0.5, 0.16],
          [659.25, 0.68, 0.16],
          [783.99, 0.86, 0.18],
          [1046.5, 1.06, 0.48],
          [1318.51, 1.06, 0.48],
        ];

    for (const [freq, offset, dur] of notes) {
      this.playTone(ctx, freq, now + offset, dur, 'sawtooth', isMajor ? 0.22 : 0.18);
      this.playTone(ctx, freq * 2, now + offset, dur * 0.8, 'triangle', 0.1);
    }

    // 3. Sparkling bell chimes
    const bells = [1567.98, 2093.0, 2637.02];
    bells.forEach((freq, idx) => {
      this.playTone(ctx, freq, now + (isMajor ? 2.15 : 1.65) + idx * 0.11, 0.35, 'sine', 0.16);
    });

    return true;
  }

  async startLoop({ isMajor = false, maxDurationMs = 90_000 } = {}) {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    if (ctx.state !== 'running') return false;

    this.isPlaying = true;
    this.playFanfareBurst(isMajor);

    const periodMs = isMajor ? 3_200 : 3_000;
    this.loopTimer = setInterval(() => {
      if (!this.isPlaying) return;
      this.playFanfareBurst(isMajor);
    }, periodMs);

    this.autoStopTimer = setTimeout(() => {
      this.stop();
    }, maxDurationMs);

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
