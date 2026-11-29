import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortalEarthquakeSource } from './portalEarthquakes.js';

const record = {
  id: 'us111',
  geometry: { type: 'Point', coordinates: [-93, 45] },
  properties: {
    magnitude: 3.4,
    depthKm: 6,
    place: 'Test point',
    occurredAt: '2026-11-29T04:00:00Z',
  },
};
test('exact public portal route preserves original quake renderer model and omits browser credentials', async () => {
  let called;
  const source = createPortalEarthquakeSource({
    fetchImpl: async (...args) => {
      called = args;
      return new Response(
        JSON.stringify({ schemaVersion: 1, features: [record] }),
      );
    },
  });
  const rows = await source.getSnapshot();
  assert.equal(called[0], '/api/public/v1/earthquakes');
  assert.equal(called[1].credentials, 'omit');
  assert.equal(called[1].redirect, 'error');
  assert.deepEqual(rows, [
    {
      stableId: 'us111',
      usgsId: 'us111',
      lon: -93,
      lat: 45,
      mag: 3.4,
      depthKm: 6,
      place: 'Test point',
      time: Date.parse(record.properties.occurredAt),
    },
  ]);
});
test('bad, non-current and throttled snapshots are not reported to the original renderer as current', async () => {
  for (const data of [
    { schemaVersion: 1, stale: true, features: [] },
    { schemaVersion: 3, features: [record] },
    {
      schemaVersion: 1,
      features: [
        { ...record, geometry: { type: 'Point', coordinates: [-250, 45] } },
      ],
    },
  ]) {
    const p = createPortalEarthquakeSource({
      fetchImpl: async () => new Response(JSON.stringify(data)),
    });
    await assert.rejects(p.getSnapshot(), /earthquake data|public earthquake/);
  }
  const refused = createPortalEarthquakeSource({
    fetchImpl: async () => new Response('', { status: 429 }),
  });
  await assert.rejects(refused.getSnapshot(), /unavailable/);
});
