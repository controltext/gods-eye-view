import * as C from './vendor/index.js';
import { createWorldviewSearch, parseDecimalCoordinates } from './worldview-search.mjs';

const get = (selector) => document.querySelector(selector);
const label = (tag, content) => Object.assign(document.createElement(tag), { textContent: content });
const state = (el, status, message) => {
  el.dataset.state = status;
  el.textContent = message;
};
const numeric = (v) => typeof v === 'number' && Number.isFinite(v);
const coords = (p) => Array.isArray(p) && numeric(p[0]) && numeric(p[1])
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const utc = (value) => {
  const d = value == null ? null : new Date(value);
  return d && Number.isFinite(+d) ? d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '';
};
const notices = get('#notices');
get('#show-notices').onclick = () => notices.showModal();
get('#close-notices').onclick = () => notices.close();
if (window.top !== window.self) get('.notice-links').hidden = true;
let viewer;
let searchPin;
const home = () => viewer?.camera.flyTo({
  destination: C.Cartesian3.fromDegrees(-98, 31, 14500000), duration: .7,
});
const mapStatus = get('#map-status');
const mapControls = get('.map-controls');
try {
  globalThis.CESIUM_BASE_URL = '/vendor/';
  viewer = new C.CesiumWidget('globe', {
    baseLayer: false, requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
  });
  viewer.scene.globe.baseColor = C.Color.fromCssColorString('#234251');
  const provider = await C.TileMapServiceImageryProvider.fromUrl('/vendor/Assets/Textures/NaturalEarthII', {
    credit: new C.Credit('Natural Earth', true),
  });
  viewer.imageryLayers.addImageryProvider(provider);
  viewer.camera.setView({ destination: C.Cartesian3.fromDegrees(-98, 31, 14500000) });
  get('#zoom-in').onclick = () => { viewer.camera.zoomIn(viewer.camera.positionCartographic.height * .38); viewer.scene.requestRender(); };
  get('#zoom-out').onclick = () => { viewer.camera.zoomOut(viewer.camera.positionCartographic.height * .62); viewer.scene.requestRender(); };
  get('#reset').onclick = home;
  state(mapStatus, 'ready', '');
} catch (error) {
  console.warn('Globe startup unavailable:', error.message);
  mapControls.hidden = true;
  viewer?.destroy();
  viewer = null;
  state(mapStatus, 'error', 'Globe unavailable in this browser. Search and layer lists still work.');
}

function fly(lon, lat, altitude = 220000) {
  if (!viewer || !coords([lon, lat])) return;
  viewer.camera.flyTo({ destination: C.Cartesian3.fromDegrees(lon, lat, altitude), duration: .8 });
}
function flyPlace(result) {
  if (viewer) {
    if (searchPin) viewer.entities.remove(searchPin);
    searchPin = viewer.entities.add({
      position: C.Cartesian3.fromDegrees(result.lon, result.lat),
      point: { pixelSize: 13, color: C.Color.AQUAMARINE, outlineColor: C.Color.BLACK, outlineWidth: 2 },
    });
    fly(result.lon, result.lat);
  }
  return result.lat.toFixed(4) + ', ' + result.lon.toFixed(4);
}
const searchStatus = get('#search-status');
const searchResults = get('#search-results');
const queryInput = get('#query');
let placeLookup;
let searchVersion = 0;
async function lookup() {
  if (!placeLookup) placeLookup = fetch('/worldview-places.json', {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000),
  }).then((response) => {
    if (!response.ok) throw Error('Index not available');
    return response.json();
  }).then(createWorldviewSearch).catch((error) => { placeLookup = null; throw error; });
  return placeLookup;
}
function selectPlace(result) {
  const position = flyPlace(result);
  state(searchStatus, 'ready', result.kind === 'coordinate' ? 'Coordinates · ' + position : result.label + ' · ' + position);
}
async function submitSearch() {
  const id = ++searchVersion;
  const query = queryInput.value.trim();
  searchResults.replaceChildren();
  if (!query) {
    state(searchStatus, 'empty', 'Enter a city or decimal latitude, longitude.');
    return;
  }
  const coordinate = parseDecimalCoordinates(query);
  if (coordinate) { selectPlace(coordinate); return; }
  if (/^\s*[+\-.\d]+[\s,]+[+\-.\d]+\s*$/.test(query)) {
    state(searchStatus, 'error', 'Enter latitude −90 to 90 and longitude −180 to 180, separated by a comma.');
    return;
  }
  state(searchStatus, 'loading', 'Searching the place index…');
  try {
    const search = await lookup();
    if (id !== searchVersion) return;
    const results = search(query);
    for (const result of results) {
      const li = label('li', '');
      const button = label('button', result.label);
      button.type = 'button';
      button.addEventListener('click', () => selectPlace(result));
      li.append(button);
      searchResults.append(li);
    }
    state(searchStatus, results.length ? 'ready' : 'empty', results.length
      ? 'Select a result to move the globe.'
      : 'No matches in the city index. Try a city and region, or enter coordinates.');
  } catch {
    if (id === searchVersion) state(searchStatus, 'error', 'The place index could not load. Try again or use coordinates.');
  }
}
get('#find').addEventListener('click', submitSearch);
queryInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    void submitSearch();
  }
});
queryInput.addEventListener('input', () => {
  ++searchVersion;
  searchResults.replaceChildren();
  state(searchStatus, 'idle', 'Submit a city, town, or decimal coordinate pair.');
});

const quakeStyle = { color: C?.Color?.fromCssColorString('#ff8256'), outline: C?.Color?.BLACK };
const alertStyle = { color: C?.Color?.fromCssColorString('#ffda53'), outline: C?.Color?.BLACK };
const controllers = new Map();
function officialUrl(layer, raw) {
  try {
    const parsed = new URL(raw);
    const host = layer === 'earthquakes' ? 'earthquake.usgs.gov' : 'api.weather.gov';
    return parsed.protocol === 'https:' && parsed.hostname === host && !parsed.port
      && !parsed.username && !parsed.password && parsed.pathname.startsWith(
        layer === 'earthquakes' ? '/earthquakes/eventpage/' : '/alerts/',
      ) ? parsed.href : null;
  } catch { return null; }
}
function appendSource(root, layer, sourceURL) {
  const url = officialUrl(layer, sourceURL);
  if (url) {
    const a = label('a', layer === 'earthquakes' ? 'Event details at USGS' : 'Official NWS alert');
    a.href = url;
    // An embedded sandbox intentionally supplies no popup or external navigation permission.
    if (window.top === window.self) { a.target = '_blank'; a.rel = 'noopener noreferrer'; root.append(a); }
  }
}
function displayLayer(layer, list, features, geoSource, pointSource) {
  const pageSize = 25;
  let count = 0;
  const next = label('button', 'Show more');
  next.type = 'button';
  const more = label('li', '');
  more.append(next);
  const show = () => {
    more.remove();
    for (const f of features.slice(count, count + pageSize)) {
      const p = f.properties || {};
      const li = label('li', '');
      const details = label('details', '');
      const point = f.geometry?.type === 'Point' && coords(f.geometry.coordinates)
        ? f.geometry.coordinates : null;
      if (layer === 'earthquakes') {
        details.append(label('summary', 'M' + (numeric(p.magnitude) ? p.magnitude.toFixed(1) : '?') + ' · ' + (p.place || 'Earthquake')));
        details.append(label('p', [utc(p.occurredAt), numeric(p.depthKm) ? p.depthKm + ' km deep' : ''].filter(Boolean).join(' · ')));
      } else {
        details.append(label('summary', p.event || 'Weather alert'));
        details.append(label('p', [p.headline, p.area, p.severity ? 'Severity: ' + p.severity : '',
          utc(p.endsAt ?? p.expiresAt) ? 'Ends ' + utc(p.endsAt ?? p.expiresAt) : '',
          !f.geometry ? (p.representativePoints?.some(coords) ? 'Map point is approximate, not an alert boundary.' : 'Area listed; no map geometry supplied.') : 'Reported alert area'
        ].filter(Boolean).join(' · ')));
      }
      const approximate = !f.geometry && p.representativePoints?.find(coords);
      const polygon = geoSource?.entities.getById(String(f.id));
      if (viewer && (point || polygon || approximate)) {
        const locate = label('button', approximate ? 'Show approximate area' : 'Show on globe');
        locate.type = 'button';
        locate.onclick = () => {
          const destination = point || approximate;
          if (destination) fly(destination[0], destination[1], approximate ? 500000 : 460000);
          else if (polygon) void viewer.flyTo(polygon, { duration: .8 });
        };
        details.append(locate);
      }
      appendSource(details, layer, p.eventUrl);
      li.append(details);
      list.append(li);
    }
    count = Math.min(count + pageSize, features.length);
    if (count < features.length) list.append(more);
  };
  next.onclick = show;
  show();
}

async function plot(layer, feed) {
  if (!viewer) return [null, null];
  const points = new C.CustomDataSource(layer + '-points');
  const color = layer === 'earthquakes' ? quakeStyle : alertStyle;
  const add = (position, size, opacity, id) => {
    if (!coords(position)) return;
    points.entities.add({
      id, position: C.Cartesian3.fromDegrees(position[0], position[1]),
      point: { pixelSize: size, color: color.color.withAlpha(opacity), outlineColor: color.outline, outlineWidth: 1 },
    });
  };
  const polygons = [];
  for (const f of feed) {
    if (f.geometry?.type === 'Point') add(f.geometry.coordinates, 8, 1, 'earthquake-' + f.id);
    else if (['Polygon','MultiPolygon'].includes(f.geometry?.type))
      polygons.push({ type:'Feature', id: String(f.id), geometry: f.geometry, properties: {} });
    else if (Array.isArray(f.properties?.representativePoints))
      f.properties.representativePoints.slice(0, 8).forEach((point, n) => add(point, 6, .75, 'approx-' + f.id + '-' + n));
  }
  const shapes = polygons.length ? await C.GeoJsonDataSource.load({
    type: 'FeatureCollection', features: polygons,
  }, {
    stroke: color.color, fill: color.color.withAlpha(.24), strokeWidth: 2, clampToGround: false,
  }) : null;
  return [shapes, points];
}

function initLayer(layer, sourceLabel) {
  const dom = get('#layer-' + layer);
  const checkbox = dom.querySelector('input');
  const message = dom.querySelector('.layer-status');
  const list = dom.querySelector('.layer-results');
  const refresh = dom.querySelector('.refresh');
  let rendered = [];
  let token = 0;
  let timer;
  const clear = () => {
    for (const source of rendered) if (source) viewer?.dataSources.remove(source, true);
    rendered = [];
  };
  const load = async () => {
    const id = ++token;
    const signal = new AbortController();
    controllers.get(layer)?.abort();
    controllers.set(layer, signal);
    refresh.disabled = true;
    state(message, 'loading', 'Loading ' + sourceLabel + '…');
    try {
      const response = await fetch('/api/public/v1/' + layer, {
        credentials: 'omit', redirect: 'error',
        signal: AbortSignal.any([signal.signal, AbortSignal.timeout(14000)]),
      });
      if (response.status === 429) {
        const retry = Number.parseInt(response.headers.get('retry-after'), 10) || 60;
        throw Error('Refresh limit reached. Try again in ' + retry + ' seconds.');
      }
      if (!response.ok) throw Error(sourceLabel + ' unavailable. Try refreshing in a minute.');
      const payload = await response.json();
      if (payload.schemaVersion !== 1 || payload.unavailable || !Array.isArray(payload.features))
        throw Error(sourceLabel + ' unavailable. Try refreshing in a minute.');
      const features = payload.features;
      const staged = await plot(layer, features);
      if (id !== token || !checkbox.checked) return;
      clear();
      const attached = [];
      for (const source of staged) if (source) {
        await viewer.dataSources.add(source);
        attached.push(source);
      }
      if (id !== token || !checkbox.checked) {
        for (const source of attached) viewer.dataSources.remove(source, true);
        return;
      }
      rendered = attached;
      viewer?.scene.requestRender();
      list.replaceChildren();
      displayLayer(layer, list, features, staged[0], staged[1]);
      const when = utc(payload.observedAt ?? payload.fetchedAt);
      state(message, payload.stale ? 'stale' : features.length ? 'ready' : 'empty',
        [payload.stale ? 'Out of date' : '', features.length ? features.length + (layer === 'earthquakes' ? ' events' : ' alerts') :
          layer === 'earthquakes' ? 'No matching earthquakes' : 'No active alerts',
          payload.truncated ? 'Partial results' : '',
          payload.approximateCount ? payload.approximateCount + ' use approximate zone centers' : '',
          payload.unmappedCount ? payload.unmappedCount + ' list only' : '',
          when, sourceLabel].filter(Boolean).join(' · '));
    } catch (error) {
      if (id === token && checkbox.checked) {
        clear();
        list.replaceChildren();
        state(message, 'error', error.name === 'TimeoutError' || error.name === 'TypeError'
          ? sourceLabel + ' could not be reached. Try refreshing.' : error.message);
      }
    } finally {
      if (id === token) refresh.disabled = false;
    }
  };
  checkbox.addEventListener('change', () => {
    refresh.hidden = !checkbox.checked;
    if (checkbox.checked) {
      void load();
      timer = setInterval(() => { if (!document.hidden && checkbox.checked) void load(); }, 300000);
    } else {
      ++token;
      clearInterval(timer);
      controllers.get(layer)?.abort();
      clear();
      list.replaceChildren();
      state(message, 'off', 'Off · ' + sourceLabel);
    }
  });
  refresh.addEventListener('click', () => void load());
}

initLayer('earthquakes', 'USGS');
initLayer('alerts', 'NOAA / NWS');
window.addEventListener('pagehide', () => { for (const c of controllers.values()) c.abort(); });
