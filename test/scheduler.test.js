import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../src/defaults.js';
import { evaluateSchedule, validateSchedulerConfig } from '../src/scheduler.js';

test('auto scheduler evaluates Europe/Berlin Dec 22 08:45-15:00 CET accurately', () => {
  // 2026-12-22 08:44:00 CET == 07:44:00 UTC (before)
  const before = evaluateSchedule(DEFAULT_CONFIG, new Date('2026-12-22T07:44:00Z'));
  assert.equal(before.windowPhase, 'before');
  assert.equal(before.inWindow, false);
  assert.equal(before.shouldPoll, false);
  assert.equal(before.msUntilStart, 60_000);

  // 2026-12-22 08:45:00 CET == 07:45:00 UTC (active start)
  const start = evaluateSchedule(DEFAULT_CONFIG, new Date('2026-12-22T07:45:00Z'));
  assert.equal(start.windowPhase, 'active');
  assert.equal(start.inWindow, true);
  assert.equal(start.shouldPoll, true);

  // 2026-12-22 14:59:59 CET == 13:59:59 UTC (active end)
  const active = evaluateSchedule(DEFAULT_CONFIG, new Date('2026-12-22T13:59:59Z'));
  assert.equal(active.windowPhase, 'active');
  assert.equal(active.shouldPoll, true);

  // 2026-12-22 15:00:01 CET == 14:00:01 UTC (after)
  const after = evaluateSchedule(DEFAULT_CONFIG, new Date('2026-12-22T14:00:01Z'));
  assert.equal(after.windowPhase, 'after');
  assert.equal(after.shouldPoll, false);
});

test('manual_on and manual_off override scheduler window', () => {
  const beforeTime = new Date('2026-12-20T22:00:00Z');
  const activeTime = new Date('2026-12-22T10:00:00Z');

  const manualOn = evaluateSchedule({ ...DEFAULT_CONFIG, mode: 'manual_on' }, beforeTime);
  assert.equal(manualOn.shouldPoll, true);

  const manualOff = evaluateSchedule({ ...DEFAULT_CONFIG, mode: 'manual_off' }, activeTime);
  assert.equal(manualOff.shouldPoll, false);
});

test('validateSchedulerConfig rejects invalid inputs', () => {
  assert.throws(() =>
    validateSchedulerConfig({
      date: '2026-12-22',
      startTime: '15:00',
      endTime: '08:45',
      timezone: 'Europe/Berlin',
    })
  );
  assert.throws(() =>
    validateSchedulerConfig({
      date: '2026-12-22',
      startTime: '08:45',
      endTime: '15:00',
      timezone: 'Mars/Olympus',
    })
  );
});
