import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../src/server.js';
import { SourceClient } from '../src/sources.js';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'elgordo-test-'));
}

test('HTTP API serves state, persists config, falls back from RTVE to El Mundo, and runs simulations', async () => {
  const dataDir = createTempDir();
  let rtveShouldFail = false;

  const mockFetch = async (url) => {
    if (url.includes('navidad.europapress.es')) {
      if (rtveShouldFail) {
        return new Response('upstream error', { status: 503 });
      }
      if (url.includes('primeros.js')) {
        return new Response(
          'var primeros = [null,null,null,null,null,null,null,null,null,null,null,null,null]; var primerosActualizacion = "0001-01-01T00:00:00";',
          { status: 200 }
        );
      }
      return new Response('var pedrea = [null]; var pedreaActualizacion = "0001-01-01T00:00:00";', {
        status: 200,
      });
    }
    if (url.includes('e00-loterias.uecdn.es')) {
      return new Response(
        JSON.stringify({ estado: 1, premios: { '7849': 1000 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('api-lottery.vocento.com')) {
      const match = url.match(/numbers\/(\d{5})/);
      const num = match ? match[1] : '00000';
      const prize = num === '07849' ? 100 : num === '32272' ? 20 : num === '70693' ? 100 : 0;
      return new Response(JSON.stringify({ year: 2026, number: num, prize, amount: 20 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('not found', { status: 404 });
  };

  const app = createApp({
    dataDir,
    sourceClient: new SourceClient({ fetchImpl: mockFetch }),
    autoStartPoller: false,
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Health & static UI
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);

    const html = await (await fetch(`${base}/`)).text();
    assert.ok(html.includes('El Gordo Live-Tracker'));

    // Initial state has 10 seeded tickets with leading zero 07849
    const initial = await (await fetch(`${base}/api/state`)).json();
    assert.equal(initial.tickets.length, 10);
    assert.equal(initial.totals.stakeEur, 200);
    assert.ok(initial.tickets.some((t) => t.nummer === '07849'));

    // Update config & verify persistence on disk
    const updated = await (
      await fetch(`${base}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'manual_on',
          intervalSeconds: 20,
          scheduler: { date: '2026-12-22', startTime: '08:30', endTime: '15:30', timezone: 'Europe/Berlin' },
        }),
      })
    ).json();
    assert.equal(updated.config.mode, 'manual_on');
    assert.equal(updated.config.scheduler.startTime, '08:30');
    const savedOnDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
    assert.equal(savedOnDisk.mode, 'manual_on');

    // Manual poll succeeds with primary RTVE
    const poll1 = await (await fetch(`${base}/api/poll`, { method: 'POST' })).json();
    assert.equal(poll1.polling.activeSource.id, 'rtve');
    assert.equal(poll1.totals.payoutEur, 0);

    // Simulate RTVE outage -> automatic fallback to El Mundo + automatic Vocento cross-check on winner 07849!
    rtveShouldFail = true;
    const poll2 = await (await fetch(`${base}/api/poll`, { method: 'POST' })).json();
    assert.equal(poll2.polling.activeSource.id, 'elmundo');
    assert.equal(poll2.totals.payoutEur, 100);
    const ticket07849 = poll2.tickets.find((t) => t.nummer === '07849');
    assert.equal(ticket07849.payoutEur, 100);
    assert.equal(ticket07849.verification.status, 'confirmed');

    // Simulation mode: 2025 real draw
    const sim2025 = await (
      await fetch(`${base}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: '2025' }),
      })
    ).json();
    assert.equal(sim2025.simulation.type, '2025');
    assert.equal(sim2025.totals.payoutEur, 120);

    // Simulation mode: dedicated 7-tier prize simulations on leading-zero ticket 07849
    const expectedTiers = [
      ['reintegro', 20],
      ['pedrea', 100],
      ['quinto', 6_000],
      ['cuarto', 20_000],
      ['tercero', 50_000],
      ['segundo', 125_000],
      ['gordo', 400_000],
    ];
    let prevNonce = sim2025.simulation.nonce;
    for (const [tier, expectedEur] of expectedTiers) {
      const simTier = await (
        await fetch(`${base}/api/simulate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'tier', tier, ticket: '07849' }),
        })
      ).json();
      assert.equal(simTier.simulation.type, 'tier');
      assert.equal(simTier.simulation.tier, tier);
      assert.ok(simTier.simulation.nonce > prevNonce);
      prevNonce = simTier.simulation.nonce;
      assert.equal(simTier.tickets.find((t) => t.nummer === '07849').payoutEur, expectedEur);
      assert.equal(simTier.totals.payoutEur, expectedEur);
    }

    // Invalid tier returns 400
    const badTierRes = await fetch(`${base}/api/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'tier', tier: 'invalid_tier' }),
    });
    assert.equal(badTierRes.status, 400);

    // Simulation mode: backwards-compatible progressive Test-Gewinn Stage 1 -> Stage 2
    const simW1 = await (
      await fetch(`${base}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'test_win' }),
      })
    ).json();
    assert.equal(simW1.simulation.stage, 1);
    assert.equal(simW1.tickets.find((t) => t.nummer === '07849').payoutEur, 100);

    const simW2 = await (
      await fetch(`${base}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'test_win' }),
      })
    ).json();
    assert.equal(simW2.simulation.stage, 2);
    assert.equal(simW2.tickets.find((t) => t.nummer === '43351').payoutEur, 400_000);

    // Stop simulation returns cleanly to live polling
    rtveShouldFail = false;
    const afterStop = await (await fetch(`${base}/api/simulate/stop`, { method: 'POST' })).json();
    assert.equal(afterStop.simulation, null);
    assert.equal(afterStop.polling.activeSource.id, 'rtve');
    assert.equal(afterStop.totals.payoutEur, 0);
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
