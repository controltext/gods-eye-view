import { loadBundledJson } from '../data/bundledJson.js';
import { fromDegrees } from '../geo/ellipsoid.js';
import { decodeRing } from '../data/adminBoundaries.js';
import { cssColor } from '../render/color.js';

const pack = new URL('../data/local_data/natural_earth/populated_places.json', import.meta.url);

const bordersPack = new URL('../data/local_data/natural_earth/countries.json', import.meta.url);

// Keep known geodetic paths with about 20 km minimum sample spacing, including
// their closing edges. This is an overview, not a high-resolution boundary map.
export function simplifyBorder(ring) {
  if (ring.length < 6) return null;
  const out = [ring[0]];
  for (const [lon,lat] of ring.slice(1)) {
    const [oldLon,oldLat] = out.at(-1);
    const dx = ((lon - oldLon + 540) % 360 - 180) *
      Math.max(.16, Math.cos((lat + oldLat) * Math.PI / 360));
    if (Math.hypot(dx, lat - oldLat) >= .17) out.push([lon,lat]);
  }
  if (out.length < 3) return null;
  out.push(out[0]);
  return out;
}

export function inViewport(lat, lon, rect) {
  return !rect || (lat >= rect.south && lat <= rect.north &&
    (rect.west <= rect.east ? lon >= rect.west && lon <= rect.east
      : lon >= rect.west || lon <= rect.east));
}

export function rankAtHeight(height) {
  return height > 12_000_000 ? 2 : height > 3_500_000 ? 4 : height > 900_000 ? 6 : 10;
}

/**
 * Same-origin Natural Earth names, kept outside the renderer's picking surface,
 * below interactive overlays. Culls against the view rectangle and ellipsoid
 * horizon; declutters in screen space. Decorative text cannot intercept input.
 */
export function mountPortalGazetteer(renderer, { signal } = {}) {
  const container = document.getElementById('cesiumContainer');
  const host = container?.parentElement;
  if (!host || !renderer?.query?.project || !renderer?.frame?.on) return () => {};
  const canvas = document.createElement('canvas');
  canvas.id = 'worldview-map-labels';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  host.append(canvas);
  let places = [];
  let disposed = false;
  let last = -Infinity;
  let lastKey = '';
  function paint(frame) {
    if (disposed || places.length === 0 || frame.now - last < 65) return;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const pose = renderer.camera.pose();
    const key = [width, height, ratio, pose.lon, pose.lat, pose.height, pose.heading, pose.pitch, pose.roll].join(':');
    if (lastKey === key) return;
    lastKey = key;
    last = frame.now;
    const columns = Math.round(width * ratio);
    const rows = Math.round(height * ratio);
    if (canvas.width !== columns) canvas.width = columns;
    if (canvas.height !== rows) canvas.height = rows;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#10181a';
    ctx.fillStyle = '#fff9ea';
    const maxLabels = width < 500 ? 14 : 33;
    const rankLimit = rankAtHeight(pose.height);
    const rect = renderer.camera.viewRectangle?.();
    const occupied = [];
    const shown = [];
    for (const [name, lat, lon, rank, , position] of places) {
      if (rank > rankLimit) break;
      if (!inViewport(lat, lon, rect)) continue;
      const point = renderer.query.project(position);
      if (!point || point.x < 15 || point.x > width - 20 || point.y < 125 || point.y > height - 70 ||
          renderer.query.isOccluded?.(position)) continue;
      const right = point.x + 11 + ctx.measureText(name).width;
      if (right >= width - 9) continue;
      const box = { left: point.x - 4, right, top: point.y - 12, bottom: point.y + 12 };
      if (occupied.some(b => b.left < box.right && box.left < b.right && b.top < box.bottom && box.top < b.bottom)) continue;
      occupied.push(box);
      shown.push(name);
      ctx.beginPath();
      ctx.arc(point.x, point.y, 2.1, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.fill();
      ctx.strokeText(name, point.x + 7, point.y);
      ctx.fillText(name, point.x + 7, point.y);
      if (shown.length >= maxLabels) break;
    }
    canvas.dataset.visibleLabels = String(shown.length);
    if (shown.length) canvas.dataset.firstLabel = shown[0];
    else delete canvas.dataset.firstLabel;
  }
  const off = renderer.frame.on('postRender', paint);
  let borders;
  if (renderer.draw?.lines) loadBundledJson(bordersPack, { signal }).then((data) => {
    if (disposed || signal?.aborted) return;
    const color = cssColor('rgba(13, 37, 44, .82)');
    const items = [];
    for (const feature of data.features) {
      for (const polygon of feature.polygons ?? []) {
        const outer = simplifyBorder(decodeRing(polygon[0], feature.d ?? data.meta.decimals));
        if (!outer) continue;
        items.push({id: String(items.length), positions: outer.map(([lon,lat]) => fromDegrees(lon,lat)),
          mode: 'draped', clampTo: 'overlay', pickable: false, widthPx: 1.2,
          style: {kind: 'solid', color}});
      }
    }
    borders = renderer.draw.lines({ id:'worldview-basemap-outlines', pickable:false });
    borders.set(items);
    canvas.dataset.outlineCount = String(items.length);
    renderer.frame.requestRender('worldview-borders');
  }).catch(() => {
    borders?.dispose();
    borders = null;
  });
  loadBundledJson(pack, { signal }).then((data) => {
    if (disposed || signal?.aborted) return;
    places = data.places
      .filter(([name, lat, lon, rank]) => typeof name === 'string' && [lat, lon, rank].every(Number.isFinite))
      .sort((a, b) => a[3] - b[3] || b[4] - a[4])
      .map((row) => [...row, fromDegrees(row[2], row[1], 120)]);
    renderer.frame.requestRender('worldview-city-labels');
  }).catch(() => {
    if (!disposed && !signal?.aborted) canvas.dataset.state = 'unavailable';
  });
  return () => {
    disposed = true;
    off();
    borders?.dispose();
    canvas.remove();
  };
}
