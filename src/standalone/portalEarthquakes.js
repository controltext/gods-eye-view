import { normalizeEarthquakeSnapshot } from '../layers/earthquakes/records.js';
import { readResponseJsonCapped } from '../sources/httpBody.js';

// The public staging ingress alone owns this exact, read-only feed route.
// Do not fall back to a workstation provider or any caller-selected URL.
export function createPortalEarthquakeSource({
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  return {
    async getSnapshot({ signal } = {}) {
      const deadline = AbortSignal.any(
        [signal, AbortSignal.timeout(12000)].filter(Boolean),
      );
      const response = await fetchImpl('/api/public/v1/earthquakes', {
        credentials: 'omit',
        redirect: 'error',
        signal: deadline,
      });
      if (!response.ok) throw Error('Public earthquake data unavailable');
      const payload = await readResponseJsonCapped(
        response,
        1024 * 1024,
        deadline,
      );
      if (
        payload?.schemaVersion !== 1 ||
        payload.unavailable ||
        payload.stale ||
        !Array.isArray(payload.features) ||
        payload.features.length > 1200
      )
        throw Error('Public earthquake data unavailable or stale');
      // Translate to the original USGS adapter shape so its existing renderer
      // owns all markers, criteria, details, motion, and attribution.
      const features = payload.features.map(({ id, geometry, properties }) => ({
        type: 'Feature',
        id,
        geometry: {
          type: geometry?.type,
          coordinates: [
            ...(geometry?.coordinates || []),
            properties?.depthKm ?? null,
          ],
        },
        properties: {
          mag: properties?.magnitude,
          place: properties?.place,
          time: Date.parse(properties?.occurredAt),
        },
      }));
      const rows = normalizeEarthquakeSnapshot({
        type: 'FeatureCollection',
        features,
      });
      if (!rows) throw Error('Invalid public earthquake data');
      return rows;
    },
  };
}
