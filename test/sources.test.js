import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SourceClient,
  parseElMundoJson,
  parseRtvePedreaJs,
  parseRtvePrimerosJs,
} from '../src/sources.js';

test('parseRtvePrimerosJs and parseRtvePedreaJs parse pre-draw and live JS payloads', () => {
  const preDrawPrimeros = `/* copyright */
var primeros = [null, null, null, null, null, null, null, null, null, null, null, null, null];
var primerosActualizacion = "0001-01-01T00:00:00"`;
  const pre = parseRtvePrimerosJs(preDrawPrimeros);
  assert.equal(pre.primeros.length, 13);
  assert.ok(pre.primeros.every((v) => v === null));

  const livePrimeros = `var primeros = [79432, 70048, null, null, null, null, null, null, null, null, null, null, null];
var primerosActualizacion = "2026-12-22T11:20:05"`;
  const live = parseRtvePrimerosJs(livePrimeros);
  assert.equal(live.primeros[0], 79432);
  assert.equal(live.primeros[1], 70048);
  assert.equal(live.updatedAt, '2026-12-22T11:20:05');

  const livePedrea = `var pedrea = [32, 7849, 43351]; var pedreaActualizacion = "2026-12-22T11:21:00";`;
  const ped = parseRtvePedreaJs(livePedrea);
  assert.equal(ped.pedreaNumbers.length, 3);
  assert.equal(ped.pedreaSet.has(7849), true);
});

test('parseElMundoJson handles pre-draw array and live object with serie->decimo conversion', () => {
  const pre = parseElMundoJson({ estado: 0, premios: [] });
  assert.equal(pre.drawStatus, 'not_started');
  assert.equal(pre.prizeCount, 0);

  const live = parseElMundoJson({
    estado: '2',
    premios: { '7849': 1000, '79432': 4000000, '2': 200 },
  });
  assert.equal(live.drawStatus, 'provisional_complete');
  assert.equal(live.prizePerDecimoByInt.get(7849), 100);
  assert.equal(live.prizePerDecimoByInt.get(79432), 400_000);
  assert.equal(live.prizePerDecimoByInt.get(2), 20);
});

test('SourceClient reuses ETag cache on 304 Not Modified', async () => {
  let calls = 0;
  const mockFetch = async (url, opts) => {
    calls += 1;
    if (opts.headers['If-None-Match'] === '"etag-1"') {
      return new Response(null, { status: 304 });
    }
    if (url.includes('primeros.js')) {
      return new Response(
        'var primeros = [43351,null,null,null,null,null,null,null,null,null,null,null,null]; var primerosActualizacion = "2026-12-22T10:00:00";',
        { status: 200, headers: { etag: '"etag-1"' } }
      );
    }
    return new Response('var pedrea = [7849]; var pedreaActualizacion = "2026-12-22T10:00:00";', {
      status: 200,
      headers: { etag: '"etag-1"' },
    });
  };

  const client = new SourceClient({ fetchImpl: mockFetch });
  const first = await client.fetchRtve();
  assert.equal(first.notModified, false);
  assert.equal(first.primeros[0], 43351);

  const second = await client.fetchRtve();
  assert.equal(second.notModified, true);
  assert.equal(second.primeros[0], 43351);
  assert.equal(second.pedreaSet.has(7849), true);
  assert.equal(calls, 4);
});
