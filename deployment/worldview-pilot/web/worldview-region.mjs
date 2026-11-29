// Offline regional context from the bundled, public-domain Natural Earth packs.
const RAD = Math.PI / 180;
const EARTH_KM = 6371;
const valid = (lat, lon) => Number.isFinite(lat) && Math.abs(lat) <= 90 &&
  Number.isFinite(lon) && Math.abs(lon) <= 180;

export function regionalCameraHeight(compact) {
  return compact ? 1520000 : 1280000;
}

export function distanceKm(from, to) {
  const a = from.lat * RAD;
  const b = to.lat * RAD;
  const sinPhi = Math.sin((b - a) / 2);
  const sinLambda = Math.sin((to.lon - from.lon) * RAD / 2);
  const h = sinPhi ** 2 + Math.cos(a) * Math.cos(b) * sinLambda ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
}

export function nearbyPlaces(data, center) {
  if (!valid(center?.lat, center?.lon) || !Array.isArray(data?.tables?.places)) return [];
  const { places, countries, divisions } = data.tables;
  const matches = [];
  for (let i = 0; i < places.length; i++) {
    const [name, lat, lon, , population, countryIndex, divisionIndex] = places[i];
    const id = 'place:' + i;
    if (id === center.id || !name || !valid(lat, lon) || Math.abs(lat - center.lat) > 5) continue;
    const km = distanceKm(center, { lat, lon });
    if (km < 1 || km > 440) continue;
    const division = divisions[divisionIndex]?.[0];
    const country = countries[countryIndex]?.[0];
    const label = [...new Set([name, division, country].filter(Boolean))].join(', ');
    matches.push({ id, name, kind: 'place', label, lat, lon, km, population });
  }
  return matches.sort((a, b) => a.km - b.km || b.population - a.population).slice(0, 8);
}

export function regionLines(data, center) {
  if (data?.schema !== 1 || !valid(center?.lat, center?.lon)) return [];
  const x = Math.round(center.lon * 100);
  const y = Math.round(center.lat * 100);
  const lonRange = Math.min(4200, 970 / Math.max(.16, Math.cos(center.lat * RAD)));
  const latRange = 1100;
  const inLon = (min, max) => [x, x + 36000, x - 36000].some(
    (origin) => min < origin + lonRange && max > origin - lonRange,
  );
  const picked = [];
  for (const kind of ['country', 'lake', 'river', 'region']) {
    for (const [left, bottom, right, top, deltas] of data[kind] || []) {
      if (top < y - latRange || bottom > y + latRange || !inLon(left, right)) continue;
      const dx = Math.min(Math.abs((left + right) / 2 - x), 36000 - Math.abs((left + right) / 2 - x));
      const dy = Math.abs((bottom + top) / 2 - y);
      const rank = kind === 'river' ? 120 : kind === 'lake' ? 20 : 0;
      picked.push({ kind, deltas, distance: Math.max(0, Math.hypot(dx, dy)) + rank });
    }
  }
  const draw = [];
  let vertices = 0;
  for (const { kind, deltas } of picked.sort((a, b) => a.distance - b.distance).slice(0, 200)) {
    if (vertices + deltas.length / 2 > 6500) continue;
    const coords = [];
    let lon = 0;
    let lat = 0;
    for (let i = 0; i < deltas.length; i += 2) {
      lon += deltas[i];
      lat += deltas[i + 1];
      coords.push(lon / 100, lat / 100);
    }
    vertices += coords.length / 2;
    draw.push({ kind, coords });
  }
  return draw;
}
