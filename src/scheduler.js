/**
 * Timezone-aware polling scheduler using native Intl.DateTimeFormat (no dependencies).
 * Default: Europe/Berlin, 2026-12-22 08:45–15:00 CET.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(timeZone) {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function validateSchedulerConfig(scheduler) {
  if (!scheduler || typeof scheduler !== 'object') {
    throw new Error('Scheduler-Konfiguration fehlt');
  }
  if (!DATE_RE.test(scheduler.date || '')) {
    throw new Error('Ungueltiges Datum (Format YYYY-MM-DD erwartet)');
  }
  if (!TIME_RE.test(scheduler.startTime || '')) {
    throw new Error('Ungueltige Startzeit (Format HH:MM erwartet)');
  }
  if (!TIME_RE.test(scheduler.endTime || '')) {
    throw new Error('Ungueltige Endzeit (Format HH:MM erwartet)');
  }
  if (!isValidTimeZone(scheduler.timezone)) {
    throw new Error(`Ungueltige Zeitzone: ${scheduler.timezone}`);
  }
  const startMs = zonedWallTimeToUtcMs(scheduler.date, scheduler.startTime, scheduler.timezone);
  const endMs = zonedWallTimeToUtcMs(scheduler.date, scheduler.endTime, scheduler.timezone);
  if (endMs <= startMs) {
    throw new Error('Endzeit muss nach der Startzeit liegen');
  }
  return {
    date: scheduler.date,
    startTime: scheduler.startTime,
    endTime: scheduler.endTime,
    timezone: scheduler.timezone,
  };
}

export function getZonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const map = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') {
      map[part.type] = Number.parseInt(part.value, 10);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour,
    minute: map.minute,
    second: map.second,
  };
}

export function formatInTimeZone(date, timeZone) {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

/**
 * Converts a wall-clock date/time in an IANA timezone to UTC epoch milliseconds.
 */
export function zonedWallTimeToUtcMs(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const targetAsUtc = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  let guess = targetAsUtc;

  for (let i = 0; i < 2; i++) {
    const parts = getZonedParts(new Date(guess), timeZone);
    const guessWallAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      0
    );
    guess -= guessWallAsUtc - targetAsUtc;
  }
  return guess;
}

/**
 * Evaluates current scheduler state and whether polling should be active right now.
 */
export function evaluateSchedule(config, now = new Date()) {
  const { mode, scheduler } = config;
  const tz = scheduler.timezone || 'Europe/Berlin';
  const nowMs = now.getTime();
  const startMs = zonedWallTimeToUtcMs(scheduler.date, scheduler.startTime, tz);
  const endMs = zonedWallTimeToUtcMs(scheduler.date, scheduler.endTime, tz);

  let windowPhase = 'before';
  if (nowMs >= startMs && nowMs <= endMs) {
    windowPhase = 'active';
  } else if (nowMs > endMs) {
    windowPhase = 'after';
  }

  const inWindow = windowPhase === 'active';
  let shouldPoll = false;
  let reason = '';

  if (mode === 'manual_on') {
    shouldPoll = true;
    reason = 'Manuell eingeschaltet';
  } else if (mode === 'manual_off') {
    shouldPoll = false;
    reason = 'Manuell pausiert';
  } else {
    shouldPoll = inWindow;
    if (windowPhase === 'before') {
      reason = `Wartet auf Zeitfenster (${scheduler.date}, ${scheduler.startTime}–${scheduler.endTime})`;
    } else if (windowPhase === 'active') {
      reason = `Aktives Zeitfenster (${scheduler.startTime}–${scheduler.endTime})`;
    } else {
      reason = `Zeitfenster beendet (${scheduler.date}, ${scheduler.endTime})`;
    }
  }

  return {
    mode,
    shouldPoll,
    inWindow,
    windowPhase,
    reason,
    timezone: tz,
    nowIso: now.toISOString(),
    nowFormatted: formatInTimeZone(now, tz),
    windowStartIso: new Date(startMs).toISOString(),
    windowEndIso: new Date(endMs).toISOString(),
    msUntilStart: Math.max(0, startMs - nowMs),
    msUntilEnd: Math.max(0, endMs - nowMs),
  };
}
