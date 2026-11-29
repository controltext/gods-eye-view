import * as C from './vendor/index.js';
import { createWorldviewSearch, parseDecimalCoordinates } from './worldview-search.mjs';
import { distanceKm, nearbyPlaces, regionalCameraHeight, regionLines } from './worldview-region.mjs';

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
let selectedPlace;
let regionImagery;
let regionalGrade = false;
const compact = window.matchMedia('(max-width: 620px)');
const drawer = get('#layer-drawer');
drawer.open = !compact.matches;
const activeLayers = get('#active-layers');
const mapKey = get('#map-key');
const refreshLayerDisplay = () => {
  const active = document.querySelectorAll('.layer input:checked').length;
  activeLayers.textContent = active + ' active';
  mapKey.hidden = !get('#toggle-alerts').checked ||
    !['ready', 'stale'].includes(get('#layer-alerts .layer-status').dataset.state);
};
const overview = () => C.Cartesian3.fromDegrees(-98, 31, compact.matches ? 19000000 : 17700000);
const home = () => viewer?.camera.flyTo({ destination: overview(), duration: .7 });
const readMapPosition = () => {
  const mainPosition = viewer?.camera.positionCartographic;
  if (!mainPosition) return;
  const { latitude, longitude } = mainPosition;
  const show = (v, pos, neg) => Math.abs(C.Math.toDegrees(v)).toFixed(2) + '°' + (v < 0 ? neg : pos);
  get('#map-position').textContent = 'View · ' + show(latitude, 'N', 'S') + ' / ' + show(longitude, 'E', 'W');
};
const mapStatus = get('#map-status');
const mapControls = get('.map-controls');
try {
  globalThis.CESIUM_BASE_URL = '/vendor/';
  C.CreditDisplay.cesiumCredit = new C.Credit('CesiumJS', true);
  viewer = new C.CesiumWidget('globe', {
    creditContainer: get('#render-credits'),
    baseLayer: false, requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
  });
  viewer.scene.backgroundColor = C.Color.fromCssColorString('#090e14');
  if (viewer.scene.skyBox) viewer.scene.skyBox.show = false;
  if (viewer.scene.sun) viewer.scene.sun.show = false;
  if (viewer.scene.moon) viewer.scene.moon.show = false;
  if (viewer.scene.skyAtmosphere) {
    viewer.scene.skyAtmosphere.saturationShift = -.54;
    viewer.scene.skyAtmosphere.brightnessShift = -.33;
  }
  viewer.scene.globe.showGroundAtmosphere = false;
  viewer.scene.globe.baseColor = C.Color.fromCssColorString('#14222b');
  const provider = await C.TileMapServiceImageryProvider.fromUrl('/vendor/Assets/Textures/NaturalEarthII', {
    credit: new C.Credit('Natural Earth', true),
  });
  const imagery = viewer.imageryLayers.addImageryProvider(provider);
  regionImagery = imagery;
  imagery.brightness = .68;
  imagery.contrast = 1.13;
  imagery.saturation = .48;
  viewer.camera.setView({ destination: overview() });
  viewer.camera.moveEnd.addEventListener(readMapPosition);
  viewer.scene.preRender.addEventListener(updateRegionGrade);
  readMapPosition();
  get('#zoom-in').onclick = () => { viewer.camera.zoomIn(viewer.camera.positionCartographic.height * .38); viewer.scene.requestRender(); };
  get('#zoom-out').onclick = () => { viewer.camera.zoomOut(viewer.camera.positionCartographic.height * .62); viewer.scene.requestRender(); };
  get('#reset').onclick = home;
  get('#static-credits').hidden = true;
  state(mapStatus, 'ready', '');
} catch (error) {
  console.warn('Globe startup unavailable:', error.message);
  mapControls.hidden = true;
  viewer?.destroy();
  viewer = null;
  state(mapStatus, 'error', 'Globe unavailable in this browser. Search and layer lists still work.');
}

function fly(lon, lat, altitude = regionalCameraHeight(compact.matches)) {
  if (!viewer || !coords([lon, lat])) return;
  viewer.camera.flyTo({ destination: C.Cartesian3.fromDegrees(lon, lat, altitude), duration: .8,
    orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
  });
}
const regionPanel = get('#regional-details');
const regionCaption = get('#region-caption');
const nearbyList = get('#nearby-places');
const nearbyStatus = get('#nearby-status');
const mapContextEntities = [];
let regionLoad;
let regionVersion = 0;

function updateRegionGrade() {
  if (!regionImagery || !viewer) return;
  const close = Boolean(selectedPlace && viewer.camera.positionCartographic.height < 5000000);
  if (close !== regionalGrade) {
    regionalGrade = close;
    // The packaged world raster is deliberately faded below the regional
    // threshold: no muddy, enlarged pixels masquerading as street detail.
    regionImagery.alpha = close ? .24 : 1;
    regionImagery.saturation = close ? .12 : .48;
    viewer.scene.requestRender();
  }
}

function loadRegionLines() {
  if (!regionLoad) regionLoad = fetch('/worldview-regions.json', {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000),
  }).then((response) => {
    if (!response.ok) throw Error('Context outlines not available');
    return response.json();
  }).catch((error) => { regionLoad = null; throw error; });
  return regionLoad;
}

const clearMapContext = () => {
  for (const ent of mapContextEntities.splice(0)) viewer?.entities.remove(ent);
};
const context = (props) => {
  if (viewer) mapContextEntities.push(viewer.entities.add(props));
};
const showShort = (place) => place.name || place.label.split(',')[0];

function mapName(place, selected = false) {
  const rgba = selected ? '#b5f5e1' : '#d8e4e5';
  const mark = C.Color.fromCssColorString(rgba);
  const distanceDisplayCondition = new C.DistanceDisplayCondition(0, selected ? 5100000 : 2950000);
  return {
    position: C.Cartesian3.fromDegrees(place.lon, place.lat),
    point: { pixelSize: selected ? 11 : 5, color: mark, outlineWidth: selected ? 2 : 1,
      outlineColor: C.Color.fromCssColorString('#0b1720'), distanceDisplayCondition },
    label: {
      text: selected && place.kind === 'coordinate' ? 'Selected coordinates' : showShort(place),
      font: selected ? '600 14px system-ui' : '500 12px system-ui',
      pixelOffset: new C.Cartesian2(selected ? 13 : 8, selected ? -13 : 9),
      horizontalOrigin: C.HorizontalOrigin.LEFT,
      style: C.LabelStyle.FILL_AND_OUTLINE,
      fillColor: mark,
      outlineColor: C.Color.fromCssColorString('#0b1720'),
      outlineWidth: selected ? 4 : 3,
      distanceDisplayCondition,
    },
  };
}

function showContext(result) {
  const id = ++regionVersion;
  selectedPlace = result;
  const position = result.lat.toFixed(4) + ', ' + result.lon.toFixed(4);
  get('#selected-region').textContent = result.kind === 'coordinate' ? 'Selected coordinates' : result.label;
  get('#region-coordinates').textContent = position;
  regionPanel.hidden = false;
  regionPanel.open = !compact.matches;
  nearbyList.replaceChildren();
  state(nearbyStatus, 'loading', 'Loading nearby places…');
  regionCaption.hidden = false;
  clearMapContext();
  if (searchPin) viewer?.entities.remove(searchPin);
  if (viewer) {
    searchPin = viewer.entities.add(mapName(result, true));
    fly(result.lon, result.lat);
  }

  void lookup().then(({ data }) => {
    if (id !== regionVersion) return;
    const nearby = nearbyPlaces(data, result);
    for (const place of nearby.slice(0, compact.matches ? 4 : 5)) {
      const row = label('li', '');
      const item = label('button', '');
      item.type = 'button';
      item.append(label('span', showShort(place)));
      const distance = label('span', Math.round(place.km) + ' km');
      distance.className = 'nearby-distance';
      item.append(distance);
      item.onclick = () => {
        selectPlace(place);
        regionPanel.querySelector('summary').focus();
      };
      row.append(item);
      nearbyList.append(row);
    }
    const labeled = [];
    for (const place of nearby) {
      // Keep close-by places navigable in the list, without stacking their
      // text over the selected label on a narrow display.
      if (place.km < (compact.matches ? 100 : 24)) continue;
      if (labeled.some((other) => distanceKm(place, other) < (compact.matches ? 70 : 35))) continue;
      context(mapName(place));
      labeled.push(place);
      if (labeled.length === (compact.matches ? 3 : 5)) break;
    }
    state(nearbyStatus, nearby.length ? 'ready' : 'empty',
      nearby.length ? '' : 'No indexed places within 440 km.');
    viewer?.scene.requestRender();
  }).catch(() => {
    if (id === regionVersion) state(nearbyStatus, 'error', 'Nearby place index is unavailable. Coordinates remain usable.');
  });

  if (viewer) void loadRegionLines().then((data) => {
    if (id !== regionVersion) return;
    for (const line of regionLines(data, result)) {
      const kind = line.kind;
      const [lineColor, width, alpha] = kind === 'country'
        ? ['#a7bec5', 1.45, .53] : kind === 'lake'
        ? ['#72a8c6', 1.45, .65] : kind === 'river'
        ? ['#72a8c6', 1.10, .48] : ['#8aa2ac', 1.02, .36];
      context({ polyline: {
        positions: C.Cartesian3.fromDegreesArray(line.coords),
        width,
        material: C.Color.fromCssColorString(lineColor).withAlpha(alpha),
        distanceDisplayCondition: new C.DistanceDisplayCondition(0, 5200000),
      } });
    }
    viewer.scene.requestRender();
  }).catch(() => {
    if (id === regionVersion) regionCaption.textContent = 'Natural Earth regional map · Outlines unavailable';
  });
  regionCaption.textContent = 'Regional map · No street imagery';
  return position;
}

get('#recenter-region').onclick = () => {
  if (selectedPlace) fly(selectedPlace.lon, selectedPlace.lat);
};

const searchStatus = get('#search-status');
const searchResults = get('#search-results');
const queryInput = get('#query');
const clearSearch = get('#clear-search');
clearSearch.onclick = () => {
  queryInput.value = '';
  queryInput.dispatchEvent(new Event('input'));
  if (searchPin) viewer?.entities.remove(searchPin);
  searchPin = null;
  ++regionVersion;
  selectedPlace = null;
  clearMapContext();
  regionPanel.hidden = true;
  regionCaption.hidden = true;
  viewer?.scene.requestRender();
  queryInput.focus();
};
let placeLookup;
let searchVersion = 0;
async function lookup() {
  if (!placeLookup) placeLookup = fetch('/worldview-places.json', {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000),
  }).then((response) => {
    if (!response.ok) throw Error('Index not available');
    return response.json();
  }).then((data) => ({ data, search: createWorldviewSearch(data) })).catch((error) => { placeLookup = null; throw error; });
  return placeLookup;
}
function selectPlace(result) {
  const position = showContext(result);
  searchResults.replaceChildren();
  if (compact.matches) drawer.open = false;
  if (document.activeElement !== queryInput && document.activeElement !== get('#find')) get('#find').focus();
  state(searchStatus, 'ready', 'Regional view · ' + position);
}
async function submitSearch() {
  const id = ++searchVersion;
  const query = queryInput.value.trim();
  clearSearch.hidden = !query;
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
    const { search } = await lookup();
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
  clearSearch.hidden = !queryInput.value;
  state(searchStatus, 'idle', 'City names or decimal latitude, longitude.');
});

const quakeStyle = { color: C?.Color?.fromCssColorString('#f69a7f'), outline: C?.Color?.BLACK };
const alertStyle = { color: C?.Color?.fromCssColorString('#f0c889'), outline: C?.Color?.BLACK };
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
          if (compact.matches) {
            drawer.open = false;
            drawer.querySelector('summary').focus();
          }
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
  const add = (position, size, opacity, id, approximate = false) => {
    if (!coords(position)) return;
    points.entities.add({
      id, position: C.Cartesian3.fromDegrees(position[0], position[1]),
      point: {
        pixelSize: size,
        color: approximate ? C.Color.TRANSPARENT : color.color.withAlpha(opacity),
        outlineColor: approximate ? color.color.withAlpha(.85) : color.outline,
        outlineWidth: approximate ? 1.5 : 1,
      },
    });
  };
  const polygons = [];
  const weatherCells = new Set();
  for (const f of feed) {
    if (f.geometry?.type === 'Point') {
      const mag = f.properties?.magnitude ?? 3;
      add(f.geometry.coordinates, Math.max(4.25, Math.min(9, 3 + (mag - 2.3) * 1.65)), .85, 'earthquake-' + f.id);
    } else if (['Polygon','MultiPolygon'].includes(f.geometry?.type)) {
      polygons.push({ type:'Feature', id: String(f.id), geometry: f.geometry, properties: {} });
    } else if (Array.isArray(f.properties?.representativePoints)) {
      // One center per alert, then one marker per coarse cell. Full source
      // counts, exact polygons and every selectable alert remain intact.
      const point = f.properties.representativePoints.find(coords);
      if (!point) continue;
      const cell = Math.floor((point[0] + 180) / 2.5) + ':' + Math.floor((point[1] + 90) / 2.5);
      if (weatherCells.has(cell)) continue;
      weatherCells.add(cell);
      add(point, 6, 1, 'approx-' + f.id, true);
    }
  }
  const shapes = polygons.length ? await C.GeoJsonDataSource.load({
    type: 'FeatureCollection', features: polygons,
  }, {
    stroke: color.color, fill: color.color.withAlpha(.17), strokeWidth: 1.5, clampToGround: false,
  }) : null;
  return [shapes, points];
}

function initLayer(layer, sourceLabel) {
  const dom = get('#layer-' + layer);
  const checkbox = dom.querySelector('input');
  const message = dom.querySelector('.layer-status');
  const list = dom.querySelector('.layer-results');
  const refresh = dom.querySelector('.refresh');
  const actions = dom.querySelector('.layer-actions');
  const showEvents = dom.querySelector('.show-events');
  const eventLabel = layer === 'alerts' ? 'alerts' : 'events';
  const setListOpen = (open) => {
    list.hidden = !open;
    showEvents.setAttribute('aria-expanded', String(open));
    showEvents.textContent = (open ? 'Hide ' : 'View ') + eventLabel;
  };
  showEvents.onclick = () => setListOpen(list.hidden);
  showEvents.disabled = true;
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
      showEvents.disabled = !features.length;
      const when = utc(payload.observedAt ?? payload.fetchedAt);
      state(message, payload.stale ? 'stale' : features.length ? 'ready' : 'empty',
        [payload.stale ? 'Out of date' : '', features.length ? features.length + (layer === 'earthquakes' ? ' events' : ' alerts') :
          layer === 'earthquakes' ? 'No matching earthquakes' : 'No active alerts',
          payload.truncated ? 'Partial results' : '',
          payload.approximateCount ? payload.approximateCount + ' with approximate zone centers (markers thinned)' : '',
          payload.unmappedCount ? payload.unmappedCount + ' list only' : '',
          when, sourceLabel].filter(Boolean).join(' · '));
      refreshLayerDisplay();
    } catch (error) {
      if (id === token && checkbox.checked) {
        clear();
        list.replaceChildren();
        setListOpen(false);
        showEvents.disabled = true;
        state(message, 'error', error.name === 'TimeoutError' || error.name === 'TypeError'
          ? sourceLabel + ' could not be reached. Try refreshing.' : error.message);
        refreshLayerDisplay();
      }
    } finally {
      if (id === token) refresh.disabled = false;
    }
  };
  checkbox.addEventListener('change', () => {
    refresh.hidden = !checkbox.checked;
    actions.hidden = !checkbox.checked;
    refreshLayerDisplay();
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
      showEvents.disabled = true;
      setListOpen(false);
    }
  });
  refresh.addEventListener('click', () => void load());
}

initLayer('earthquakes', 'USGS');
initLayer('alerts', 'NOAA / NWS');
window.addEventListener('pagehide', () => { for (const c of controllers.values()) c.abort(); });
