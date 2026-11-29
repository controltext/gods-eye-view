import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPilotFeeds, USGS_WEEK_FEED, NWS_ACTIVE_FEED } from './feeds.js';

const START = Date.parse('2026-11-29T04:00:00Z');
const MINUTE = 60_000;
const DAY = MINUTE * 1440;
const at = (delta = 0) => new Date(START + delta).toISOString();
const JSON_RESPONSE = { headers: { 'content-type': 'application/geo+json' } };
const response = (data) => new Response(JSON.stringify(data), JSON_RESPONSE);
const quakeCollection = (features) => ({
  type: 'FeatureCollection',
  metadata: { generated: START, count: features.length, status: 200 },
  features,
});
const alertsCollection = (features, extra) => ({
  type: 'FeatureCollection',
  updated: at(),
  features,
  ...extra,
});
const quake = (
  id,
  properties = {},
  geometry = { type: 'Point', coordinates: [-100, 40, 4] },
) => ({
  type: 'Feature',
  id,
  geometry,
  properties: {
    type: 'earthquake',
    mag: 3,
    time: START - 1000,
    updated: START,
    place: 'Central\tPlains',
    url: 'https://untrusted.example/file',
    ...properties,
  },
});
const alert = (suffix, properties = {}, geometry = null) => ({
  type: 'Feature',
  geometry,
  properties: {
    id: `urn:oid:2.49.0.1.840.0.${suffix}`,
    status: 'Actual',
    scope: 'Public',
    messageType: 'Alert',
    event: 'Flood Watch',
    sent: at(-1000),
    effective: at(1000),
    expires: at(15 * MINUTE),
    severity: 'Minor',
    certainty: 'Likely',
    urgency: 'Future',
    areaDesc: 'Central\nPlains',
    web: 'https://untrusted.example/file',
    ...properties,
  },
});

test('USGS selects exactly registered weekly source, validates geographic positions and filters category/time', async () => {
  let request;
  const feed = createPilotFeeds({
    now: () => START,
    fetchImpl: async (...args) => {
      request = args;
      return response(
        quakeCollection([
          quake('us-old', { time: START - 7 * DAY - 1 }),
          quake('us-label-rounds-up', { mag: 2.49 }),
          quake('us-nonarbitrary', { mag: 2.5 }),
          quake('us-blast', { type: 'quarry blast' }),
          quake(
            'us-invalid-coordinates',
            {},
            { type: 'Point', coordinates: [-200, 40] },
          ),
          quake('us-nonarbitrary', { updated: START - 1 }),
        ]),
      );
    },
  });
  const got = await feed.earthquakes({ url: 'https://untrusted.example/file' });
  assert.equal(request[0], USGS_WEEK_FEED);
  assert.equal(request[1].method, 'GET');
  assert.equal(request[1].redirect, 'error');
  assert.equal(Object.hasOwn(request[1], 'body'), false);
  assert.equal(got.observedAt, at());
  assert.equal(got.schemaVersion, 1);
  assert.equal(got.unavailable, false);
  assert.equal(got.truncated, true);
  assert.deepEqual(got.features, [
    {
      type: 'Feature',
      id: 'us-nonarbitrary',
      geometry: { type: 'Point', coordinates: [-100, 40] },
      properties: {
        magnitude: 2.5,
        place: 'Central Plains',
        occurredAt: at(-1000),
        updatedAt: at(),
        depthKm: 4,
        eventUrl:
          'https://earthquake.usgs.gov/earthquakes/eventpage/us-nonarbitrary',
      },
    },
  ]);
});

test('NWS keeps usable official polygons, independently labels known local zone centroids, and leaves unknown zones unmapped', async () => {
  const polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-100, 40],
        [-100, 41],
        [-99, 40],
        [-100, 40],
      ],
    ],
  };
  const zoneKeys = Array.from(
    { length: 10 },
    (_, i) => `MNZ0${String(i).padStart(2, '0')}`,
  );
  const zones = zoneKeys.map(
    (key) => `https://api.weather.gov/zones/forecast/${key}`,
  );
  const zonePoints = Object.fromEntries(
    zoneKeys.map((key, idx) => [key, [-90 + idx, 44]]),
  );
  const feed = createPilotFeeds({
    now: () => START,
    zonePoints,
    fetchImpl: async (url, options) => {
      assert.equal(url, NWS_ACTIVE_FEED);
      assert.match(options.headers['User-Agent'], /control-text\.com/);
      assert.equal(options.redirect, 'error');
      return response(
        alertsCollection(
          [
            alert(
              'polygon',
              {
                severity: 'Severe',
                affectedZones: zones,
                headline: 'Flood\u202E Watch',
              },
              polygon,
            ),
            alert('centroid', { affectedZones: zones }),
            alert('unknown', {
              affectedZones: [
                'https://untrusted.example/zones/forecast/MNZ000',
                'https://api.weather.gov/zones/firewx/MNZ000',
                'https://api.weather.gov/zones/forecast/MNZ999',
                'https://api.weather.gov/zones/forecast/MNZ000?unexpected=1',
              ],
            }),
            alert('expired', { expires: at(-1) }),
            alert('ended', { ends: at(-1) }),
            alert('keepalive', { status: 'Test' }),
            alert('cancel', { messageType: 'Cancel' }),
            alert('restricted', { scope: 'Restricted' }),
          ],
          { pagination: { next: 'https://untrusted.example/' } },
        ),
      );
    },
  });
  const got = await feed.alerts();
  assert.equal(got.truncated, true);
  assert.equal(got.approximateCount, 1);
  assert.equal(got.unmappedCount, 1);
  assert.equal(got.features.length, 3);
  const [exact, approx, unmapped] = got.features;
  assert.deepEqual(exact.geometry, polygon);
  assert.equal(exact.properties.headline, 'Flood Watch');
  assert.deepEqual(exact.properties.representativePoints, []);
  assert.equal(approx.geometry, null);
  assert.deepEqual(
    approx.properties.representativePoints,
    zoneKeys.slice(0, 8).map((key) => zonePoints[key]),
  );
  assert.equal(approx.properties.representativePointsLimited, true);
  assert.equal(unmapped.geometry, null);
  assert.deepEqual(unmapped.properties.representativePoints, []);
  assert.equal(
    exact.properties.eventUrl,
    'https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.polygon',
  );
});

test('NWS never fills invalid or oversized polygon; fresh valid no-alert differs from malformed unavailable', async () => {
  const positions = Array.from({ length: 3000 }, () => [-100, 40]);
  const polygons = [
    { type: 'Polygon', coordinates: [positions] },
    {
      type: 'Polygon',
      coordinates: [
        [
          [-100, 40],
          [-100, 41],
          [-99, 40],
          [-99, 41],
        ],
      ],
    },
  ];
  const replies = [
    alertsCollection(
      polygons.map((geometry, i) => alert(`shape${i}`, {}, geometry)),
    ),
    alertsCollection([]),
    {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {} }],
      updated: at(),
    },
  ];
  let now = START;
  const feed = createPilotFeeds({
    now: () => now,
    fetchImpl: async () => response(replies.shift()),
  });
  const tooBig = await feed.alerts();
  assert.equal(tooBig.unavailable, false);
  assert.equal(tooBig.unmappedCount, 2);
  now += MINUTE;
  const empty = await feed.alerts();
  assert.equal(empty.unavailable, false);
  assert.equal(empty.stale, false);
  assert.equal(empty.features.length, 0);
  now += 11 * MINUTE;
  const bad = await feed.alerts();
  assert.equal(bad.unavailable, true);
  assert.equal(bad.stale, false);
  assert.equal(bad.fetchedAt, null);
});

test('requests coalesce, successful data is reused, Retry-After is respected, expired alerts never display in stale rows', async () => {
  let now = START;
  let count = 0;
  let complete;
  const fetchImpl = () => {
    count++;
    if (count === 1)
      return new Promise((resolve) => {
        complete = resolve;
      });
    return new Response('busy', {
      status: 429,
      headers: { 'Retry-After': '150' },
    });
  };
  const feed = createPilotFeeds({ fetchImpl, now: () => now });
  const first = feed.alerts();
  const second = feed.alerts();
  complete(
    response(
      alertsCollection([
        alert('ends-fast', { expires: at(MINUTE + 5) }),
        alert('ends-later'),
      ]),
    ),
  );
  assert.equal((await first).features.length, 2);
  assert.equal((await second).features.length, 2);
  assert.equal((await feed.alerts()).stale, false);
  assert.equal(count, 1);
  now += MINUTE + 10;
  const stale = await feed.alerts();
  assert.equal(stale.features.length, 1);
  assert.equal(stale.stale, true);
  assert.equal(stale.fetchedAt, at());
  assert.equal(count, 2);
  now += MINUTE;
  assert.equal((await feed.alerts()).stale, true);
  assert.equal(count, 2);
  now += 5 * MINUTE;
  assert.equal((await feed.alerts()).unavailable, true);
  assert.equal(count, 3);
});

test('invalid, oversized or non-JSON bodies never become snapshots; decompressed stream independently capped', async () => {
  for (const resp of [
    new Response('not JSON', {
      headers: { 'content-type': 'application/json' },
    }),
    new Response('{}', { headers: { 'content-type': 'text/html' } }),
    new Response('{}', {
      headers: {
        'content-type': 'application/json',
        'content-length': 100_000_000,
      },
    }),
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1));
          controller.close();
        },
      }),
      JSON_RESPONSE,
    ),
  ]) {
    const p = createPilotFeeds({
      now: () => START,
      fetchImpl: async () => resp,
    });
    assert.equal((await p.earthquakes()).unavailable, true);
  }
  // Success HTTP status alone does not make an outdated observation fresh.
  const p = createPilotFeeds({
    now: () => START + 21 * MINUTE,
    fetchImpl: async () => response(quakeCollection([])),
  });
  assert.equal((await p.earthquakes()).unavailable, true);
});

test('deadline bounds a never-finishing source response and stops immediate retries', async () => {
  let calls = 0;
  let signal;
  const feed = createPilotFeeds({
    timeoutMs: 10,
    fetchImpl: (url, options) => {
      calls++;
      signal = options.signal;
      return new Promise(() => {});
    },
  });
  assert.equal((await feed.alerts()).unavailable, true);
  assert.equal(signal.aborted, true);
  assert.equal((await feed.alerts()).unavailable, true);
  assert.equal(calls, 1);
});
