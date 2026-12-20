import { WinAlarmAudio, resolveAlarmTier } from './alarm.js';

const alarmAudio = new WinAlarmAudio();
const DEFAULT_TITLE = 'El Gordo Live-Tracker 2026';
const DRAW_TICK_STORAGE_KEY = 'elgordo_draw_tick_enabled';

let currentState = null;
let alarmActive = false;
let titleFlashTimer = null;
let confettiRaf = null;
let confettiWaveTimer = null;
let confettiParticles = [];
let eventSource = null;
let formHydrated = false;
let ticketsHydrated = false;
let lastHandledSimNonce = 0;
let lastLiveDrawState = null;
let drawTickEnabled = loadDrawTickPreference();

// DOM refs
const el = {
  headerYear: document.getElementById('header-year'),
  clockTz: document.getElementById('clock-tz'),
  liveClock: document.getElementById('live-clock'),
  sseBadge: document.getElementById('sse-badge'),
  sseLabel: document.getElementById('sse-label'),
  soundPill: document.getElementById('sound-pill'),
  soundStatusText: document.getElementById('sound-status-text'),
  btnSoundEnable: document.getElementById('btn-sound-enable'),
  btnTestAlarm: document.getElementById('btn-test-alarm'),
  btnMuteAlarm: document.getElementById('btn-mute-alarm'),
  inputDrawTick: document.getElementById('input-draw-tick'),
  btnTestDrawTick: document.getElementById('btn-test-draw-tick'),
  winBanner: document.getElementById('win-banner'),
  winBannerTitle: document.getElementById('win-banner-title'),
  winBannerDetails: document.getElementById('win-banner-details'),
  btnBannerAck: document.getElementById('btn-banner-ack'),
  simBanner: document.getElementById('sim-banner'),
  simBannerLabel: document.getElementById('sim-banner-label'),
  btnSimStopTop: document.getElementById('btn-sim-stop-top'),
  kpiStake: document.getElementById('kpi-stake'),
  kpiTicketCount: document.getElementById('kpi-ticket-count'),
  kpiPayoutCard: document.getElementById('kpi-payout-card'),
  kpiPayout: document.getElementById('kpi-payout'),
  kpiNetSub: document.getElementById('kpi-net-sub'),
  kpiBalanceCard: document.getElementById('kpi-balance-card'),
  kpiBalance: document.getElementById('kpi-balance'),
  kpiWinners: document.getElementById('kpi-winners'),
  kpiDrawStatus: document.getElementById('kpi-draw-status'),
  ticketsBadge: document.getElementById('tickets-badge'),
  ticketsGrid: document.getElementById('tickets-grid'),
  scheduleReason: document.getElementById('schedule-reason'),
  pollingPill: document.getElementById('polling-pill'),
  pollingPillText: document.getElementById('polling-pill-text'),
  metaWindow: document.getElementById('meta-window'),
  metaCountdown: document.getElementById('meta-countdown'),
  metaLastPoll: document.getElementById('meta-last-poll'),
  metaSource: document.getElementById('meta-source'),
  metaDrawStatus: document.getElementById('meta-draw-status'),
  metaCounts: document.getElementById('meta-counts'),
  errorBox: document.getElementById('error-box'),
  btnPollNow: document.getElementById('btn-poll-now'),
  btnCrossCheckNow: document.getElementById('btn-crosscheck-now'),
  schedulerForm: document.getElementById('scheduler-form'),
  inputDate: document.getElementById('input-date'),
  inputTimezone: document.getElementById('input-timezone'),
  inputStart: document.getElementById('input-start'),
  inputEnd: document.getElementById('input-end'),
  inputInterval: document.getElementById('input-interval'),
  inputCrossCheck: document.getElementById('input-crosscheck'),
  saveFeedback: document.getElementById('save-feedback'),
  majorsCount: document.getElementById('majors-count'),
  majorsGrid: document.getElementById('majors-grid'),
  simTicketSelect: document.getElementById('sim-ticket-select'),
  btnSim2025: document.getElementById('btn-sim-2025'),
  btnSimStop: document.getElementById('btn-sim-stop'),
  confettiCanvas: document.getElementById('confetti-canvas'),
};

const TIER_VISUALS = {
  reintegro: { confetti: 35, waves: 0, bannerKicker: 'REINTEGRO · KLEINGEWINN' },
  pedrea: { confetti: 75, waves: 0, bannerKicker: 'PEDREA · TREFFER!' },
  quinto: { confetti: 125, waves: 0, bannerKicker: '5. PREIS · GEWINN-ALARM!' },
  cuarto: { confetti: 165, waves: 1, bannerKicker: '4. PREIS · GROSSER TREFFER!' },
  tercero: { confetti: 210, waves: 1, bannerKicker: '3. PREIS · HAUPTGEWINN!' },
  segundo: { confetti: 260, waves: 2, bannerKicker: '2. PREIS · MEGA-ALARM!' },
  gordo: { confetti: 340, waves: 3, bannerKicker: 'EL GORDO · JACKPOT-ALARM!' },
};

const eurFmt = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const eurWholeFmt = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

function formatEur(val) {
  return Number.isInteger(val) ? eurWholeFmt.format(val) : eurFmt.format(val);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function loadDrawTickPreference() {
  try {
    const raw = localStorage.getItem(DRAW_TICK_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function saveDrawTickPreference(enabled) {
  try {
    localStorage.setItem(DRAW_TICK_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

function getAckStorageKey(state) {
  return `elgordo_ack_live_${state?.meta?.jahr || 2026}`;
}

function loadAckMap(state) {
  try {
    return JSON.parse(localStorage.getItem(getAckStorageKey(state)) || '{}');
  } catch {
    return {};
  }
}

function saveAckMap(state, map) {
  try {
    localStorage.setItem(getAckStorageKey(state), JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function updateSoundBadge() {
  if (alarmAudio.isUnlocked()) {
    el.soundPill.className = 'pill pill-ok';
    el.soundStatusText.textContent = 'Sound scharf (Alarm bereit)';
    el.btnSoundEnable.textContent = 'Sound aktiv';
    el.btnSoundEnable.className = 'btn btn-secondary';
  } else {
    el.soundPill.className = 'pill pill-warn';
    el.soundStatusText.textContent = 'Sound gesperrt — bitte aktivieren';
    el.btnSoundEnable.textContent = 'Sound aktivieren';
    el.btnSoundEnable.className = 'btn btn-gold';
  }
}

function clearVisualAura() {
  document.body.classList.remove('alarm-aura-segundo', 'alarm-aura-gordo');
  if (confettiWaveTimer) {
    clearInterval(confettiWaveTimer);
    confettiWaveTimer = null;
  }
}

async function triggerWinAlarm({ title, details, tier = 'pedrea', sendNotification = true }) {
  alarmActive = true;
  clearVisualAura();

  const vis = TIER_VISUALS[tier] || TIER_VISUALS.pedrea;
  const kickerEl = el.winBanner.querySelector('.win-banner-kicker');
  if (kickerEl) kickerEl.textContent = vis.bannerKicker;

  el.winBanner.className = `win-banner win-tier-${tier}`;
  el.winBannerTitle.textContent = title;
  el.winBannerDetails.textContent = details;
  el.btnMuteAlarm.disabled = false;

  if (tier === 'segundo') {
    document.body.classList.add('alarm-aura-segundo');
  } else if (tier === 'gordo') {
    document.body.classList.add('alarm-aura-gordo');
  }

  startConfetti(vis.confetti);
  if (vis.waves > 0) {
    let remainingWaves = vis.waves;
    confettiWaveTimer = setInterval(() => {
      if (!alarmActive || remainingWaves <= 0) {
        clearInterval(confettiWaveTimer);
        confettiWaveTimer = null;
        return;
      }
      remainingWaves -= 1;
      startConfetti(Math.round(vis.confetti * 0.65));
    }, 1800);
  }

  startTitleFlash(title);

  const startedAudio = await alarmAudio.startLoop({ tier });
  updateSoundBadge();
  if (!startedAudio) {
    el.winBannerDetails.textContent = `${details} (Klicke oben auf „Sound aktivieren“ für Ton!)`;
  }

  if (sendNotification && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body: details, requireInteraction: true });
    } catch {
      // ignore
    }
  }
}

function stopWinAlarm({ acknowledgeCurrent = true } = {}) {
  alarmActive = false;
  alarmAudio.stop();
  clearVisualAura();
  stopTitleFlash();
  el.winBanner.className = 'win-banner hidden';
  el.btnMuteAlarm.disabled = true;

  if (acknowledgeCurrent && currentState && !currentState.simulation && currentState.tickets) {
    const ackMap = loadAckMap(currentState);
    for (const t of currentState.tickets) {
      if (t.payoutEur > (ackMap[t.nummer] || 0)) {
        ackMap[t.nummer] = t.payoutEur;
      }
    }
    saveAckMap(currentState, ackMap);
  }
}

function startTitleFlash(alertText) {
  stopTitleFlash();
  let toggle = false;
  titleFlashTimer = setInterval(() => {
    toggle = !toggle;
    document.title = toggle ? `GEWINN! ${alertText}` : DEFAULT_TITLE;
  }, 900);
}

function stopTitleFlash() {
  if (titleFlashTimer) {
    clearInterval(titleFlashTimer);
    titleFlashTimer = null;
  }
  document.title = DEFAULT_TITLE;
}

function checkForNewWins(state) {
  const winners = (state.tickets || []).filter((t) => t.payoutEur > 0);
  if (winners.length === 0) return false;

  // In simulation mode, trigger cleanly once per simulation nonce so clicking any tier
  // (even stepping down from El Gordo to Reintegro or clicking the same tier twice) works immediately.
  if (state.simulation) {
    const nonce = Number(state.simulation.nonce || 0);
    if (nonce <= lastHandledSimNonce) return false;
    lastHandledSimNonce = nonce;

    const maxPayout = Math.max(...winners.map((t) => t.payoutEur));
    const tier =
      state.simulation.type === 'tier' && TIER_VISUALS[state.simulation.tier]
        ? state.simulation.tier
        : resolveAlarmTier(maxPayout);

    const title = `SIMULATION: ${formatEur(state.totals.payoutEur)} Gewinn!`;
    const details = winners
      .map(
        (u) =>
          `Los ${u.nummer}: ${formatEur(u.payoutEur)}${
            u.categories.length ? ` (${u.categories.map((c) => c.label).join(', ')})` : ''
          }`
      )
      .join(' · ');

    void triggerWinAlarm({ title, details, tier, sendNotification: false });
    return true;
  }

  // Live mode: trigger on first win or whenever any ticket's payout increases
  const ackMap = loadAckMap(state);
  const upgraded = [];

  for (const t of winners) {
    const prevAck = Number(ackMap[t.nummer] || 0);
    if (t.payoutEur > prevAck) {
      upgraded.push({
        nummer: t.nummer,
        payoutEur: t.payoutEur,
        deltaEur: Math.round((t.payoutEur - prevAck) * 100) / 100,
        labels: t.categories.map((c) => c.label).join(', '),
      });
    }
  }

  if (upgraded.length === 0) return false;

  const maxUpgradedPayout = Math.max(...upgraded.map((u) => u.payoutEur));
  const tier = resolveAlarmTier(maxUpgradedPayout);
  const totalDelta = upgraded.reduce((s, u) => s + u.deltaEur, 0);
  const prefix = tier === 'gordo' ? 'EL GORDO!' : maxUpgradedPayout >= 1000 ? 'HAUPTGEWINN!' : 'TREFFER!';
  const title = `${prefix} +${formatEur(totalDelta)} (Gesamt: ${formatEur(state.totals.payoutEur)})`;

  const details = upgraded
    .map((u) => `Los ${u.nummer}: ${formatEur(u.payoutEur)}${u.labels ? ` (${u.labels})` : ''}`)
    .join(' · ');

  void triggerWinAlarm({ title, details, tier, sendNotification: true });
  return true;
}

function detectNewLiveDrawNumbers(state) {
  // Never fire draw ticks during simulation mode (and preserve live baseline while simulating)
  if (state.simulation || !state.draw) return false;

  const majorSet = new Set(
    (state.draw.majorPrizes || [])
      .filter((m) => m.nummer !== null && m.nummer !== undefined)
      .map((m) => `${m.index}:${m.nummer}`)
  );
  const pedreaCount = Number(state.draw.pedreaCount || 0);

  // Initial page load: establish baseline without playing a sound
  if (lastLiveDrawState === null) {
    lastLiveDrawState = { majorSet, pedreaCount };
    return false;
  }

  let hasNewMajor = false;
  for (const key of majorSet) {
    if (!lastLiveDrawState.majorSet.has(key)) {
      hasNewMajor = true;
      break;
    }
  }
  const hasNewPedrea = pedreaCount > lastLiveDrawState.pedreaCount;

  lastLiveDrawState = { majorSet, pedreaCount };
  return hasNewMajor || hasNewPedrea;
}

/* Confetti Engine */
function startConfetti(count = 100) {
  const canvas = el.confettiCanvas;
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ['#f5c542', '#10b981', '#fbbf24', '#38bdf8', '#f87171', '#ffffff', '#fb923c'];
  for (let i = 0; i < count; i++) {
    confettiParticles.push({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.45,
      w: 7 + Math.random() * 7,
      h: 4 + Math.random() * 5,
      vx: (Math.random() - 0.5) * 5.2,
      vy: 2.5 + Math.random() * 5.2,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.22,
      color: colors[Math.floor(Math.random() * colors.length)],
      life: 160 + Math.random() * 110,
    });
  }

  if (confettiRaf) return;
  const step = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    confettiParticles = confettiParticles.filter((p) => p.life > 0 && p.y < canvas.height + 30);
    for (const p of confettiParticles) {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;
      p.life -= 1;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.min(1, p.life / 40);
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (confettiParticles.length > 0) {
      confettiRaf = requestAnimationFrame(step);
    } else {
      confettiRaf = null;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  };
  confettiRaf = requestAnimationFrame(step);
}

/* Rendering */
function formatCountdown(ms) {
  if (ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const hms = [hours, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
  return days > 0 ? `${days}d ${hms}` : hms;
}

function updateLiveClock() {
  const tz = currentState?.config?.scheduler?.timezone || 'Europe/Berlin';
  el.clockTz.textContent = tz;
  const now = new Date();
  el.liveClock.textContent = new Intl.DateTimeFormat('de-DE', {
    timeZone: tz,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }).format(now);

  if (currentState?.schedule) {
    const startMs = Date.parse(currentState.schedule.windowStartIso);
    const endMs = Date.parse(currentState.schedule.windowEndIso);
    const nowMs = now.getTime();
    if (nowMs < startMs) {
      el.metaCountdown.textContent = `Start in ${formatCountdown(startMs - nowMs)}`;
    } else if (nowMs <= endMs) {
      el.metaCountdown.textContent = `Aktiv · Ende in ${formatCountdown(endMs - nowMs)}`;
    } else {
      el.metaCountdown.textContent = 'Fenster beendet';
    }
  }
}

function formatGermanDate(isoDate) {
  if (!isoDate || !isoDate.includes('-')) return isoDate || '--';
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
}

function renderState(state) {
  currentState = state;
  el.headerYear.textContent = state.meta?.jahr || 2026;

  // Populate Test-Los dropdown once (defaulting to leading-zero 07849)
  if (!ticketsHydrated && state.tickets?.length) {
    const defaultTicket =
      state.tickets.find((t) => t.nummer.startsWith('0'))?.nummer || state.tickets[0].nummer;
    el.simTicketSelect.innerHTML = state.tickets
      .map(
        (t) =>
          `<option value="${escapeHtml(t.nummer)}"${
            t.nummer === defaultTicket ? ' selected' : ''
          }>Los ${escapeHtml(t.nummer)}</option>`
      )
      .join('');
    ticketsHydrated = true;
  }

  // Simulation Banner & Tier Buttons State
  const activeTier = state.simulation?.type === 'tier' ? state.simulation.tier : null;
  document.querySelectorAll('.tier-btn').forEach((btn) => {
    btn.classList.toggle('active-sim', btn.dataset.tier === activeTier);
  });

  if (state.simulation) {
    el.simBanner.classList.remove('hidden');
    el.simBannerLabel.textContent = state.simulation.label;
    el.btnSimStop.disabled = false;
  } else {
    el.simBanner.classList.add('hidden');
    el.btnSimStop.disabled = true;
  }

  // KPIs
  const t = state.totals;
  el.kpiStake.textContent = eurFmt.format(t.stakeEur);
  el.kpiTicketCount.textContent = `${t.ticketCount} Lose à 20 €`;
  el.kpiPayout.textContent = eurFmt.format(t.payoutEur);
  el.kpiPayout.className = `kpi-value${t.payoutEur >= 1000 ? ' gold' : t.payoutEur > 0 ? ' positive' : ''}`;
  el.kpiPayoutCard.className = `card kpi-card${t.payoutEur >= 1000 ? ' kpi-jackpot' : t.payoutEur > 0 ? ' kpi-win' : ''}`;
  el.kpiNetSub.textContent =
    t.taxEur > 0
      ? `Netto nach 20% Hacienda-Steuer: ${eurFmt.format(t.netPayoutEur)}`
      : 'Steuerfrei bis 40.000 €/Décimo';

  const balPrefix = t.balanceEur > 0 ? '+' : '';
  el.kpiBalance.textContent = `${balPrefix}${eurFmt.format(t.balanceEur)}`;
  el.kpiBalance.className = `kpi-value${t.balanceEur >= 0 ? ' positive' : ''}`;
  el.kpiWinners.textContent = `${t.winningCount} / ${t.ticketCount}`;
  el.kpiDrawStatus.textContent = state.draw.statusLabel;

  // Tickets Grid
  el.ticketsBadge.textContent = `${t.winningCount} Treffer`;
  el.ticketsBadge.className = `pill ${t.winningCount > 0 ? 'pill-ok' : 'pill-muted'}`;

  el.ticketsGrid.innerHTML = state.tickets
    .map((ticket) => {
      const cardCls = ticket.isMajorWin
        ? 'ticket-card winner major-winner'
        : ticket.isWinner
          ? 'ticket-card winner'
          : 'ticket-card';
      const payCls = ticket.isMajorWin ? 'ticket-payout major' : ticket.isWinner ? 'ticket-payout win' : 'ticket-payout zero';
      const statusText = ticket.isWinner ? 'TREFFER!' : 'Noch kein Gewinn';

      const catTags = ticket.categories
        .map(
          (c) =>
            `<span class="tag${c.major ? ' tag-major' : ''}">${escapeHtml(c.label)} (+${escapeHtml(
              formatEur(c.perDecimo)
            )})</span>`
        )
        .join('');

      let verifyTag = '';
      if (ticket.verification) {
        if (ticket.verification.status === 'confirmed') {
          verifyTag = `<span class="tag tag-verify-ok">Bestätigt (ABC/Vocento)</span>`;
        } else if (ticket.verification.status === 'pending' || ticket.verification.status === 'mismatch') {
          verifyTag = `<span class="tag tag-verify-warn">${escapeHtml(ticket.verification.note)}</span>`;
        }
      }

      return `
        <article class="${cardCls}">
          <div class="ticket-top">
            <span class="ticket-num">${escapeHtml(ticket.nummer)}</span>
            <span class="${payCls}">${escapeHtml(formatEur(ticket.payoutEur))}</span>
          </div>
          <div class="ticket-meta">
            <span>${ticket.anzahl} × ${escapeHtml(formatEur(ticket.preisEur))}</span>
            <span>${statusText}</span>
          </div>
          ${catTags || verifyTag ? `<div class="ticket-tags">${catTags}${verifyTag}</div>` : ''}
        </article>
      `;
    })
    .join('');

  // Polling & Scheduler Controls
  const sched = state.schedule;
  el.scheduleReason.textContent = sched.reason;
  if (state.simulation) {
    el.pollingPill.className = 'pill pill-gold';
    el.pollingPillText.textContent = 'Simulation';
  } else if (sched.shouldPoll) {
    el.pollingPill.className = 'pill pill-ok';
    el.pollingPillText.textContent = `Aktiv (alle ${state.config.intervalSeconds}s)`;
  } else {
    el.pollingPill.className = 'pill pill-muted';
    el.pollingPillText.textContent = 'Pausiert';
  }

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.config.mode);
  });

  el.metaWindow.textContent = `${formatGermanDate(state.config.scheduler.date)} · ${state.config.scheduler.startTime}–${state.config.scheduler.endTime}`;
  el.metaLastPoll.textContent = state.polling.lastPollFormatted || 'Noch kein Abruf';
  el.metaSource.textContent = state.polling.activeSource
    ? `${state.polling.activeSource.name}${state.polling.activeSource.latencyMs ? ` (${state.polling.activeSource.latencyMs}ms)` : ''}`
    : 'Noch nicht abgefragt';
  el.metaDrawStatus.textContent = state.draw.statusLabel;
  el.metaCounts.textContent = `${state.polling.pollCount} Abrufe · ${state.draw.pedreaCount} Pedrea`;

  if (state.polling.lastError) {
    el.errorBox.textContent = `Hinweis / Fehler beim Abruf: ${state.polling.lastError}`;
    el.errorBox.classList.remove('hidden');
  } else {
    el.errorBox.classList.add('hidden');
  }

  // Hydrate scheduler form inputs only once (or when not actively focused)
  if (!formHydrated || !el.schedulerForm.contains(document.activeElement)) {
    el.inputDate.value = state.config.scheduler.date;
    el.inputStart.value = state.config.scheduler.startTime;
    el.inputEnd.value = state.config.scheduler.endTime;
    el.inputInterval.value = state.config.intervalSeconds;
    el.inputCrossCheck.checked = Boolean(state.config.crossCheckVocento);
    const tz = state.config.scheduler.timezone;
    if (![...el.inputTimezone.options].some((o) => o.value === tz)) {
      const opt = document.createElement('option');
      opt.value = tz;
      opt.textContent = tz;
      el.inputTimezone.appendChild(opt);
    }
    el.inputTimezone.value = tz;
    formHydrated = true;
  }

  // 13 Major Prizes Board
  el.majorsCount.textContent = `${state.draw.majorDrawnCount} / ${state.draw.majorTotalCount} gezogen`;
  el.majorsCount.className = `pill ${state.draw.majorDrawnCount > 0 ? 'pill-gold' : 'pill-muted'}`;

  el.majorsGrid.innerHTML = state.draw.majorPrizes
    .map((m) => {
      const drawn = m.nummer !== null;
      return `
        <div class="major-item${m.index === 0 ? ' gordo' : ''}">
          <div>
            <div class="major-label">${escapeHtml(m.label)}</div>
            <div class="major-prize">${escapeHtml(formatEur(m.perDecimo))} / Décimo</div>
          </div>
          <div class="major-num${drawn ? ' drawn' : ''}">${drawn ? escapeHtml(m.nummer) : '-----'}</div>
        </div>
      `;
    })
    .join('');

  updateLiveClock();
  const winTriggered = checkForNewWins(state);
  const hasNewLiveNumbers = detectNewLiveDrawNumbers(state);
  if (hasNewLiveNumbers && !winTriggered && !alarmActive && drawTickEnabled && alarmAudio.isUnlocked()) {
    alarmAudio.playDrawTick();
  }
}

/* API Helpers */
async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function fetchInitialState() {
  const res = await fetch('/api/state', { cache: 'no-store' });
  if (res.ok) {
    renderState(await res.json());
  }
}

function connectSse() {
  if (eventSource) eventSource.close();
  eventSource = new EventSource('/api/events');

  eventSource.addEventListener('open', () => {
    el.sseBadge.className = 'pill pill-ok';
    el.sseLabel.textContent = 'Live verbunden';
  });

  eventSource.addEventListener('state', (evt) => {
    try {
      renderState(JSON.parse(evt.data));
    } catch {
      // ignore malformed event
    }
  });

  eventSource.addEventListener('error', () => {
    el.sseBadge.className = 'pill pill-warn';
    el.sseLabel.textContent = 'Verbindung getrennt…';
  });
}

/* Event Handlers */
el.btnSoundEnable.addEventListener('click', async () => {
  await alarmAudio.unlock({ silent: false });
  updateSoundBadge();
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
});

el.btnTestAlarm.addEventListener('click', async () => {
  await alarmAudio.unlock({ silent: true });
  updateSoundBadge();
  await triggerWinAlarm({
    title: 'TEST-ALARM — Sound & Konfetti funktionieren!',
    details: 'So klingt und blinkt der volle Alarm bei einem großen Gewinn.',
    tier: 'gordo',
    sendNotification: false,
  });
});

el.btnMuteAlarm.addEventListener('click', () => stopWinAlarm({ acknowledgeCurrent: true }));
el.btnBannerAck.addEventListener('click', () => stopWinAlarm({ acknowledgeCurrent: true }));

if (el.inputDrawTick) {
  el.inputDrawTick.checked = drawTickEnabled;
  el.inputDrawTick.addEventListener('change', () => {
    drawTickEnabled = Boolean(el.inputDrawTick.checked);
    saveDrawTickPreference(drawTickEnabled);
  });
}

if (el.btnTestDrawTick) {
  el.btnTestDrawTick.addEventListener('click', async () => {
    await alarmAudio.unlock({ silent: true });
    updateSoundBadge();
    alarmAudio.playDrawTick({ force: true });
  });
}

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    try {
      const state = await postJson('/api/config', { mode: btn.dataset.mode });
      renderState(state);
    } catch (err) {
      alert(`Fehler beim Moduswechsel: ${err.message}`);
    }
  });
});

el.btnPollNow.addEventListener('click', async () => {
  el.btnPollNow.disabled = true;
  el.btnPollNow.textContent = 'Prüfe…';
  try {
    const state = await postJson('/api/poll', { crossCheck: false });
    renderState(state);
  } catch (err) {
    alert(`Fehler beim Abruf: ${err.message}`);
  } finally {
    el.btnPollNow.disabled = false;
    el.btnPollNow.textContent = 'Jetzt prüfen';
  }
});

el.btnCrossCheckNow.addEventListener('click', async () => {
  el.btnCrossCheckNow.disabled = true;
  el.btnCrossCheckNow.textContent = 'Prüfe Vocento…';
  try {
    const state = await postJson('/api/poll', { crossCheck: true });
    renderState(state);
  } catch (err) {
    alert(`Fehler beim Gegencheck: ${err.message}`);
  } finally {
    el.btnCrossCheckNow.disabled = false;
    el.btnCrossCheckNow.textContent = 'ABC/Vocento Gegencheck';
  }
});

el.schedulerForm.addEventListener('submit', async (evt) => {
  evt.preventDefault();
  el.saveFeedback.textContent = 'Speichere…';
  try {
    const state = await postJson('/api/config', {
      intervalSeconds: Number.parseInt(el.inputInterval.value, 10),
      crossCheckVocento: el.inputCrossCheck.checked,
      scheduler: {
        date: el.inputDate.value,
        startTime: el.inputStart.value,
        endTime: el.inputEnd.value,
        timezone: el.inputTimezone.value,
      },
    });
    renderState(state);
    el.saveFeedback.textContent = 'Gespeichert!';
    setTimeout(() => {
      el.saveFeedback.textContent = '';
    }, 2500);
  } catch (err) {
    el.saveFeedback.textContent = `Fehler: ${err.message}`;
  }
});

// Dedicated 7-tier simulation buttons (auto-unlock Web Audio silently so tier sound plays immediately!)
document.querySelectorAll('.tier-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    await alarmAudio.unlock({ silent: true });
    updateSoundBadge();
    const tier = btn.dataset.tier;
    const ticket = el.simTicketSelect.value || '07849';
    btn.disabled = true;
    try {
      const state = await postJson('/api/simulate', { type: 'tier', tier, ticket });
      renderState(state);
    } catch (err) {
      alert(`Simulationsfehler: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });
});

el.btnSim2025.addEventListener('click', async () => {
  await alarmAudio.unlock({ silent: true });
  updateSoundBadge();
  el.btnSim2025.disabled = true;
  try {
    const state = await postJson('/api/simulate', { type: '2025' });
    renderState(state);
  } catch (err) {
    alert(`Simulationsfehler: ${err.message}`);
  } finally {
    el.btnSim2025.disabled = false;
  }
});

async function handleStopSimulation() {
  stopWinAlarm({ acknowledgeCurrent: false });
  lastHandledSimNonce = 0;
  try {
    const state = await postJson('/api/simulate/stop');
    renderState(state);
  } catch (err) {
    alert(`Fehler beim Zurücksetzen: ${err.message}`);
  }
}

el.btnSimStop.addEventListener('click', handleStopSimulation);
el.btnSimStopTop.addEventListener('click', handleStopSimulation);

// Keyboard shortcut: Escape acknowledges active alarm
window.addEventListener('keydown', (evt) => {
  if (evt.key === 'Escape' && alarmActive) {
    stopWinAlarm({ acknowledgeCurrent: true });
  }
});

// Mobile / iOS Safari gesture unlock: silently unlock Web Audio on first tap anywhere
// so subsequent alarms or simulation buttons play reliably without waiting for a second tap.
function handleFirstGestureUnlock() {
  if (alarmAudio.isUnlocked()) return;
  alarmAudio.unlock({ silent: true }).then((unlocked) => {
    if (unlocked) updateSoundBadge();
  });
}
window.addEventListener('touchstart', handleFirstGestureUnlock, { passive: true });
window.addEventListener('pointerdown', handleFirstGestureUnlock, { passive: true });

// Keep confetti canvas fitted on mobile orientation / viewport resize
window.addEventListener('resize', () => {
  if (confettiParticles.length > 0) {
    el.confettiCanvas.width = window.innerWidth;
    el.confettiCanvas.height = window.innerHeight;
  }
});

// Init
updateSoundBadge();
updateLiveClock();
setInterval(updateLiveClock, 1000);
fetchInitialState();
connectSse();
