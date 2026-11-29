import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { distanceKm, nearbyPlaces, regionalCameraHeight, regionLines } from '../web/worldview-region.mjs';

const asset = async (name) => JSON.parse(await readFile(new URL('../web/' + name, import.meta.url)));
const minneapolis = { id: 'place:46', lat: 44.982, lon: -93.254 };

test('Minneapolis gets real, ranged nearby places, and never suggests its own pin', async () => {
  const lookup = await asset('worldview-places.json');
  const [first, second] = nearbyPlaces(lookup, minneapolis);
  assert.equal(first.name, 'St. Paul');
  assert.ok(first.km > 13 && first.km < 15);
  assert.ok(second.km > 36 && second.km < 39);
  assert.equal(nearbyPlaces(lookup, { lat: 0, lon: -140 }).length, 0);
  assert.equal(nearbyPlaces(lookup, { lat: 99, lon: 0 }).length, 0);
});
test('great-circle distance handles the antimeridian and bounding viewport is wider on phone', () => {
  assert.ok(distanceKm({ lat: 0, lon: 179 }, { lat: 0, lon: -179 }) < 225);
  assert.ok(regionalCameraHeight(false) >= 1000000);
  assert.ok(regionalCameraHeight(true) > regionalCameraHeight(false));
});
test('regional context packs bounded real outlines and Great Lakes / river detail at Minneapolis', async () => {
  const data = await asset('worldview-regions.json');
  const lines = regionLines(data, minneapolis);
  assert.ok(lines.length <= 200);
  assert.ok(lines.reduce((total, line) => total + line.coords.length / 2, 0) <= 6500);
  for (const kind of ['country', 'region', 'lake', 'river']) assert.ok(lines.some((line) => line.kind === kind));
  assert.equal(regionLines(data, { lat: null, lon: 100 }).length, 0);
});
