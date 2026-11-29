/** Offline Worldview place lookup. This module never fetches or logs a query. */
const MAX_QUERY = 96;
const MAX_RESULTS = 20;
const DECIMAL = '[+-]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)';
const PAIR = new RegExp('^(' + DECIMAL + ')(?:\\s*,\\s*|\\s+)(' + DECIMAL + ')$');
const LATIN_FOLD = { ß: 'ss', ø: 'o', æ: 'ae', ł: 'l', đ: 'd', ı: 'i', œ: 'oe', þ: 'th' };
const COUNTRY_ALIASES = {
  US: 'United States|United States of America|USA|U.S.A.|U.S.',
  GB: 'United Kingdom|UK|U.K.|Great Britain|Britain',
  CZ: 'Czech Republic',
  KR: 'Republic of Korea|South Korea',
  KP: 'DPRK|North Korea',
  TR: 'Turkey|Türkiye',
  VN: 'Viet Nam|Vietnam',
};

function fold(value) {
  return String(value ?? '').toLowerCase()
    .replace(/[ßøæłđıœþ]/g, (c) => LATIN_FOLD[c])
    .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
    .replace(/['’‘]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim()
    .replace(/\bsaint\b/g, 'st')
    .replace(/\bsainte\b/g, 'ste');
}

function inRange(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

/** Parse decimal degrees in latitude, longitude order; a comma is optional. */
export function parseDecimalCoordinates(query) {
  if (typeof query !== 'string' || query.length > MAX_QUERY) return null;
  const match = PAIR.exec(query.trim());
  if (!match) return null;
  const lat = Number(match[1]) || 0;
  const lon = Number(match[2]) || 0;
  if (!inRange(lat, lon)) return null;
  return Object.freeze({
    id: 'coordinate:' + lat + ',' + lon, kind: 'coordinate',
    label: match[1] + ', ' + match[2], lat, lon,
  });
}

function wordsMatch(query, haystack) {
  if (!query) return false;
  const wanted = query.split(' ');
  const words = haystack.split(' ');
  let i = 0;
  for (const word of words) {
    const atEnd = i === wanted.length - 1;
    if (atEnd ? word.startsWith(wanted[i]) : word === wanted[i]) {
      if (++i === wanted.length) return true;
    }
  }
  return false;
}

function matchTier(query, name) {
  if (query === name) return 0;
  if (name.startsWith(query)) return 1;
  if (wordsMatch(query, name)) return 2;
  return -1;
}

function qualifies(raw, contexts, qualified = false) {
  return contexts.has(raw) || (qualified && raw.length >= 3 && (
    Array.from(contexts).some((item) => item.startsWith(raw))
    || raw.split(' ').every((token) => contexts.has(token))
  ));
}

function score(row, query, parts) {
  if (parts.length > 1) {
    const rank = matchTier(parts[0], row.name);
    return rank >= 0 && parts.slice(1).every((q) => qualifies(q, row.contexts, true)) ? rank : -1;
  }
  const rank = matchTier(query, row.name);
  if (rank >= 0) return rank;
  if (query.startsWith(row.name + ' ') &&
      qualifies(query.slice(row.name.length + 1), row.contexts, true)) return 3;
  return -1;
}

/**
 * Returns a synchronous search function over the vetted data file supplied by
 * the host. Rankings: exact names, prefixes, then word matches; place rank
 * breaks ties, never overrides qualifiers. Use result selection to resolve
 * homonyms. Results include no HTML and should render with textContent.
 */
export function createWorldviewSearch(data) {
  const { places, countries, divisions } = data?.tables || {};
  if (data?.schema !== 1 || !Array.isArray(places) || !Array.isArray(countries) || !Array.isArray(divisions))
    throw new TypeError('Unsupported Worldview city index');
  const rows = [];
  const labelCounts = new Map();
  for (let i = 0; i < places.length; i++) {
    if (!Array.isArray(places[i])) continue;
    const [title, lat, lon, scale, pop, countryId, divisionId] = places[i];
    if (typeof title !== 'string' || !inRange(lat, lon)) continue;
    const name = fold(title);
    if (!name) continue;
    const [country, code, constituent] = countries[countryId] || [];
    const [division, postal, iso] = divisions[divisionId] || [];
    const countryDisplay = code === 'US' ? 'United States' : country;
    const components = new Set();
    const label = [title, division, countryDisplay].filter((part) => {
      if (!part) return false;
      const norm = fold(part);
      if (components.has(norm)) return false;
      components.add(norm);
      return true;
    }).join(', ');
    const contexts = new Set([
      country, countryDisplay, code, constituent, division, postal, iso,
      ...((COUNTRY_ALIASES[code] ?? '').split('|')),
    ].map(fold).filter(Boolean));
    const labelKey = fold(label);
    labelCounts.set(labelKey, (labelCounts.get(labelKey) ?? 0) + 1);
    rows.push({ name, scale, pop, contexts, labelKey, hasCountry: Boolean(country),
      result: { id: 'place:' + i, kind: 'place', label, lat, lon } });
  }
  for (const row of rows) {
    const r = row.result;
    if (!row.hasCountry || labelCounts.get(row.labelKey) > 1) {
      r.label += ' (' + r.lat.toFixed(3) + ', ' + r.lon.toFixed(3) + ')';
    }
    Object.freeze(r);
  }
  return (query, { limit = 6 } = {}) => {
    if (typeof query !== 'string' || query.length > MAX_QUERY) return [];
    const cap = Number.isSafeInteger(limit) ? Math.max(0, Math.min(limit, MAX_RESULTS)) : 6;
    if (!cap) return [];
    const coordinate = parseDecimalCoordinates(query);
    if (coordinate) return [coordinate];
    const wanted = fold(query);
    if (wanted.length < 2 || !/\p{L}/u.test(wanted)) return [];
    const parts = query.split(',').map(fold).filter(Boolean);
    const hits = [];
    for (const row of rows) {
      const rank = score(row, wanted, parts);
      if (rank >= 0) hits.push({ row, rank });
    }
    hits.sort((a, b) => a.rank - b.rank || a.row.scale - b.row.scale || b.row.pop - a.row.pop);
    return hits.slice(0, cap).map(({ row }) => row.result);
  };
}
