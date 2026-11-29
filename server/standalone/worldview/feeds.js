// Deliberately separate from the workstation's /api provider registry.
// Neither loader receives a user URL, query, request header or credential.
export const USGS_DAY_FEED =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TTL = MINUTE;
const MAX_FEATURES = 1200;
const MAX_INPUT_FEATURES = 6000;

const QUAKE = Object.freeze({
  source: 'USGS Earthquake Hazards Program',
  attribution: 'U.S. Geological Survey (USGS)',
  sourceUrl: 'https://earthquake.usgs.gov/earthquakes/map/',
  coverage:
    'Global USGS catalog, reported magnitude 2.5 and above, past 24 hours. Detection and reporting vary by location.',
  endpoint: USGS_DAY_FEED,
  byteCap: 4 * 1024 * 1024,
  maximumAge: 15 * MINUTE,
  maxSourceAge: 20 * MINUTE,
});
function boundedText(value, max) {
  return typeof value === 'string'
    ? value
        .slice(0, max * 4)
        .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .replace(/\s+/gu, ' ')
        .trim()
        .slice(0, max)
    : '';
}

function iso(value) {
  if (
    typeof value === 'string' &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    )
  )
    return null;
  if (typeof value !== 'string' && !Number.isFinite(value)) return null;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) &&
    time.getUTCFullYear() >= 1900 &&
    time.getUTCFullYear() <= 2200
    ? time.toISOString()
    : null;
}

function position(coords) {
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > 3)
    return null;
  const [lon, lat] = coords;
  return Number.isFinite(lon) &&
    Math.abs(lon) <= 180 &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90
    ? [lon, lat]
    : null;
}

function finiteOrNull(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

function featureOf(id, geometry, properties) {
  return { type: 'Feature', id, geometry, properties };
}

function readCollection(payload, rawObservedAt, now, spec) {
  const observedAt = iso(rawObservedAt);
  const age = observedAt ? now - Date.parse(observedAt) : Infinity;
  if (
    payload?.type !== 'FeatureCollection' ||
    !Array.isArray(payload.features) ||
    payload.features.length > MAX_INPUT_FEATURES ||
    age > spec.maxSourceAge ||
    age < -2 * MINUTE
  ) {
    throw new Error('invalid_source_snapshot');
  }
  return observedAt;
}

function normalizeQuakes(payload, now) {
  const observedAt = readCollection(
    payload,
    payload?.metadata?.generated,
    now,
    QUAKE,
  );
  if (
    payload.metadata.count !== payload.features.length ||
    payload.metadata.status !== 200
  ) {
    throw new Error('incomplete_quake_snapshot');
  }
  const rows = new Map();
  let rejectedCount = 0;
  for (const raw of payload.features) {
    const p = raw?.properties;
    const id = raw?.id;
    const coords =
      raw?.geometry?.type === 'Point'
        ? position(raw.geometry.coordinates)
        : null;
    const magnitude = finiteOrNull(p?.mag, 0, 12);
    const occurredAt = iso(p?.time);
    if (
      raw?.type !== 'Feature' ||
      !coords ||
      !occurredAt ||
      magnitude === null ||
      typeof id !== 'string' ||
      !/^[a-z0-9_-]{1,64}$/i.test(id)
    ) {
      rejectedCount++;
      continue;
    }
    if (
      magnitude < 2.5 ||
      p.type !== 'earthquake' ||
      Date.parse(occurredAt) < now - DAY ||
      Date.parse(occurredAt) > now + 2 * MINUTE
    )
      continue;
    const updatedAt = iso(p.updated);
    if (
      rows.has(id) &&
      (rows.get(id).properties.updatedAt || '') >= (updatedAt || '')
    )
      continue;
    rows.set(
      id,
      featureOf(
        id,
        { type: 'Point', coordinates: coords },
        {
          magnitude,
          place: boundedText(p.place, 160) || 'Place not supplied',
          occurredAt,
          updatedAt,
          depthKm: finiteOrNull(raw.geometry.coordinates[2], -20, 800),
          eventUrl: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}`,
        },
      ),
    );
  }
  if (payload.features.length && rejectedCount === payload.features.length)
    throw new Error('unreadable_quake_snapshot');
  const all = [...rows.values()].sort((a, b) =>
    b.properties.occurredAt.localeCompare(a.properties.occurredAt),
  );
  return {
    observedAt,
    features: all.slice(0, MAX_FEATURES),
    truncated: all.length > MAX_FEATURES || rejectedCount > 0,
  };
}

function retryAt(value, at) {
  if (!value) return at + TTL;
  const target = /^\d{1,9}$/.test(value)
    ? at + Number(value) * 1000
    : Date.parse(value);
  return Number.isFinite(target) ? Math.max(at + TTL, target) : at + TTL;
}

async function discard(response) {
  // Some fetch transports resolve cancel only after the request has unwound.
  // Discard promptly; do not make callback completion part of the deadline.
  void response.body?.cancel().catch(() => {});
}

async function readBoundedJson(response, byteCap, signal) {
  const contentType = response.headers
    .get('content-type')
    ?.split(';', 1)[0]
    ?.trim()
    .toLowerCase();
  const len = response.headers.get('content-length');
  if (
    !['application/json', 'application/geo+json'].includes(contentType) ||
    (len !== null && (!/^\d+$/.test(len) || Number(len) > byteCap)) ||
    !response.body?.getReader
  ) {
    await discard(response);
    throw new Error('unsupported_source_body');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  let complete = false;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      bytes += value.byteLength;
      if (bytes > byteCap) throw new Error('source_body_too_large');
      chunks.push(
        Buffer.from(value.buffer, value.byteOffset, value.byteLength),
      );
    }
    signal.throwIfAborted();
    if (!bytes) throw new Error('missing_source_body');
    return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function stillCurrent(feature, now) {
  return Date.parse(feature.properties.occurredAt) > now - DAY;
}

function createSnapshotLoader(spec, normalize, fetchImpl, now, timeoutMs) {
  let cached;
  let pending;
  let nextAttemptAt = -Infinity;
  const describe = (stale) => {
    const time = now();
    const usable =
      cached &&
      time - cached.loadedAt <= spec.maximumAge &&
      time - Date.parse(cached.observedAt) <= spec.maxSourceAge;
    const features = usable
      ? cached.features.filter((feature) => stillCurrent(feature, time))
      : [];
    return {
      schemaVersion: 1,
      source: spec.source,
      attribution: spec.attribution,
      sourceUrl: spec.sourceUrl,
      coverage: spec.coverage,
      fetchedAt: usable ? iso(cached.loadedAt) : null,
      observedAt: usable ? cached.observedAt : null,
      stale: usable ? stale : false,
      unavailable: !usable,
      truncated: usable ? cached.truncated : false,
      unmappedCount: 0,
      approximateCount: 0,
      features,
    };
  };
  const refresh = async () => {
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('source_deadline'));
      }, timeoutMs);
    });
    try {
      const snapshot = await Promise.race([
        timeout,
        (async () => {
          const response = await fetchImpl(spec.endpoint, {
            method: 'GET',
            redirect: 'error',
            headers: {
              Accept: 'application/geo+json, application/json;q=0.9',
              'User-Agent':
                'Control Text Worldview (https://www.control-text.com/)',
            },
            signal: controller.signal,
          });
          controller.signal.throwIfAborted();
          if (response.status !== 200) {
            if ([429, 503].includes(response.status)) {
              nextAttemptAt = Math.max(
                nextAttemptAt,
                retryAt(response.headers.get('retry-after'), now()),
              );
            }
            await discard(response);
            throw new Error('source_http_error');
          }
          const payload = await readBoundedJson(
            response,
            spec.byteCap,
            controller.signal,
          );
          return normalize(payload, now());
        })(),
      ]);
      cached = { ...snapshot, loadedAt: now() };
      return describe(false);
    } catch {
      return describe(true);
    } finally {
      clearTimeout(timer);
      nextAttemptAt = Math.max(nextAttemptAt, now() + TTL);
    }
  };
  return async () => {
    if (pending) return pending;
    if (now() >= nextAttemptAt) {
      pending = refresh().finally(() => {
        pending = undefined;
      });
      return pending;
    }
    return describe(!cached || now() - cached.loadedAt >= TTL);
  };
}

export function createPublicFeeds({
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  timeoutMs = 9000,
} = {}) {
  return {
    earthquakes: createSnapshotLoader(
      QUAKE,
      normalizeQuakes,
      fetchImpl,
      now,
      timeoutMs,
    ),
  };
}
