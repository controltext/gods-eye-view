import { createCoordinateGeocoder } from './coordinateGeocoder.js';
import { createPresetGeocoder } from './presetGeocoder.js';
import { createAlpsGeocoder } from './alpsGeocoder.js';

// The original app's public-domain Natural Earth pack; same-origin and
// independent of API/credential availability.
const packUrl = new URL(
  '../data/local_data/natural_earth/populated_places.json',
  import.meta.url,
);
const fold = (value) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\bsaint\b/g, 'st');
let rows;
function load() {
  return (rows ??= fetch(packUrl, { credentials: 'omit', redirect: 'error' })
    .then((response) => {
      if (!response.ok) throw Error('Natural Earth place index unavailable');
      return response.json();
    })
    .then(({ places }) => places.map((row) => [fold(row[0]), ...row]))
    .catch((error) => {
      rows = null;
      throw error;
    }));
}
async function matching(query, signal, prefixes) {
  if (typeof query !== 'string' || query.length > 120) return [];
  const name = fold(query);
  if (name.length < 2) return [];
  signal?.throwIfAborted();
  const rows = await load();
  signal?.throwIfAborted();
  return rows
    .filter(([key]) => key === name || (prefixes && key.startsWith(name)))
    .sort(
      (a, b) =>
        Number(b[0] === name) - Number(a[0] === name) ||
        a[4] - b[4] ||
        b[5] - a[5],
    )
    .slice(0, 4);
}

function regionalViewport(lat, lng) {
  const span = 3.2;
  return {
    southwest: {
      lat: Math.max(-90, lat - span),
      lng: Math.max(-180, lng - span),
    },
    northeast: {
      lat: Math.min(90, lat + span),
      lng: Math.min(180, lng + span),
    },
  };
}
function regionalize(geocoder) {
  return {
    async geocode(query, options) {
      const outcome = await geocoder.geocode(query, options);
      if (!outcome.place) return outcome;
      const { lat, lng } = outcome.place;
      return {
        ...outcome,
        place: {
          ...outcome.place,
          types: ['locality'],
          viewport: regionalViewport(lat, lng),
        },
      };
    },
  };
}

export function createPortalGeocoders(presets) {
  return [
    regionalize(createCoordinateGeocoder()),
    createAlpsGeocoder(),
    {
      async geocode(query, { signal } = {}) {
        let hit;
        try {
          [hit] = await matching(query, signal, false);
        } catch (error) {
          signal?.throwIfAborted();
          return { place: null, answered: false };
        }
        if (!hit) return { place: null, answered: true };
        const [, name, lat, lng] = hit;
        return {
          answered: true,
          place: {
            name,
            label: name,
            lat,
            lng,
            types: ['locality'],
            exact: true,
            viewport: regionalViewport(lat, lng),
          },
        };
      },
    },
    regionalize(createPresetGeocoder({ presets })),
  ];
}

export function createPortalPlaceSuggester() {
  return {
    enabled: true,
    async suggest(query, { signal } = {}) {
      return (await matching(query, signal, true)).map(
        ([, name, latitude, longitude]) => ({
          name,
          latitude,
          longitude,
          type: 'city',
          detail: `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}° · Natural Earth`,
          source: 'natural-earth',
        }),
      );
    },
  };
}
