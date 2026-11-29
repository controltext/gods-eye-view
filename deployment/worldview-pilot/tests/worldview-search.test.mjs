import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorldviewSearch, parseDecimalCoordinates } from '../web/worldview-search.mjs';

const data = JSON.parse(readFileSync(new URL('../web/worldview-places.json', import.meta.url), 'utf8'));
const search = createWorldviewSearch(data);

test('bundled index retains whole Natural Earth populated places pack and provenance', () => {
  assert.equal(data.tables.places.length, 7342);
  assert.equal(data.upstreamCommit, 'ca96624a56bd078437bca8184e78163e5039ad19');
  assert.equal(data.license, 'Public domain');
  assert.equal(data.sources.populated_places.sourceSha256, 'fd3fa867a320cbd5c5b6bb5bc550afeec2939fb2cef688e508007282a55ac42f');
  for (const [title, lat, lon, scale, pop, c, d] of data.tables.places) {
    assert.ok(title.length > 0);
    assert.ok(Number.isFinite(lat) && Math.abs(lat) <= 90);
    assert.ok(Number.isFinite(lon) && Math.abs(lon) <= 180);
    assert.ok(Number.isFinite(scale) && scale >= 0 && scale <= 10);
    assert.ok(Number.isFinite(pop) && pop >= 0 && pop <= 14);
    assert.ok(Number.isInteger(c) && c >= -1 && c < data.tables.countries.length);
    assert.ok(Number.isInteger(d) && d >= -1 && d < data.tables.divisions.length);
  }
});

test('strict decimal parsing, coordinate order, signs and limits', () => {
  assert.deepEqual(parseDecimalCoordinates(' 44.944, -93.085 '), {
    id: 'coordinate:44.944,-93.085', kind: 'coordinate', label: '44.944, -93.085',
    lat: 44.944, lon: -93.085,
  });
  assert.deepEqual(search('+0 .125').map((r) => [r.lat, r.lon]), [[0, 0.125]]);
  assert.deepEqual(search('90 -180').map((r) => [r.lat, r.lon]), [[90, -180]]);
  assert.deepEqual(search('-90 180').map((r) => [r.lat, r.lon]), [[-90, 180]]);
  assert.deepEqual(search('-0, 0').map((r) => [r.lat, r.lon]), [[0, 0]]);
});

test('rejects malformed coordinates and decimal lookalikes instead of coercing them', () => {
  for (const q of [
    '', '12', '. , 4', ',48', '12, ', '12,,48', '12, 48, 5', '12; 48', '121W 41N',
    '48.0, 93.1 junk', '-90.0001 0', '90.0001, 180', '90, 180.01', '0 -181',
    '0x10,3', '1e1,-3', 'NaN,5', '34.1.2,-93', '44.95°,-93.11°', 'geo:44.95,-93.11',
    '۰.۲, ۱.۱', '1'.repeat(10000)+',0', null, undefined, {},
  ]) assert.equal(parseDecimalCoordinates(q), null, String(q).slice(0, 40));
  assert.deepEqual(search('-90.1 0'), []);
  assert.deepEqual(search('98 unknown fake place'), []);
});

test('common names and qualifiers behave predictably, including ambiguous names', () => {
  assert.deepEqual(search('Minneapolis').map(({ label, lat, lon }) => [label, lat, lon]),
    [['Minneapolis, Minnesota, United States', 44.982, -93.254]]);
  assert.deepEqual(search('Springfield').map(({ label }) => label), [
    'Springfield, Missouri, United States', 'Springfield, Illinois, United States',
    'Springfield, Massachusetts, United States', 'Springfield, Oregon, United States',
    'Springfield, Ohio, United States',
  ]);
  assert.equal(search('  Springfield, Illinois, US  ')[0].lat, 39.82);
  assert.equal(search('Springfield il')[0].lat, 39.82);
  assert.equal(search('Springf, il')[0].lat, 39.82);
  assert.deepEqual(search('Springfield, Chile'), []);
  assert.equal(search('London, Ontario')[0].label, 'London, Ontario, Canada');
  assert.match(search('London, England')[0].label, /United Kingdom$/);
  assert.equal(search('Saint Paul, MN')[0].label, 'St. Paul, Minnesota, United States');
});

test('city coverage spans continents; native accents and folded names match', () => {
  for (const [q, locale] of [
    ['Sao Paulo', 'Brazil'], ['Paris', 'France'], ['Lagos', 'Nigeria'], ['Tokyo', 'Japan'],
    ['Minneapolis', 'United States'], ['Sydney, Australia', 'Australia'], ['Suva', 'Fiji'],
    ['Nicosia', 'Cyprus'],
  ]) assert.match(search(q)[0].label, new RegExp(locale+'$'));
  assert.deepEqual(search('São Paulo'), search('sao paulo'));
  assert.equal(search('New Yo')[0].label, 'New York, United States');
});

test('result counts, long input, invalid constructor data, and immutability', () => {
  const many = search('sa', { limit: 500 });
  assert.equal(many.length, 20);
  assert.equal(search('sa').length, 6);
  assert.equal(search('sa', { limit: 2 }).length, 2);
  assert.equal(search('sa', { limit: 0 }).length, 0);
  assert.deepEqual(search('x'.repeat(97)), []);
  assert.deepEqual(search('a'), []);
  assert.throws(() => createWorldviewSearch({}), /Unsupported/);
  assert.ok(Object.isFrozen(many[0]));
});

test('no network calls: even a known result, an unknown result and a coordinate work offline', () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network not allowed'); };
  try {
    assert.equal(createWorldviewSearch(data)('Paris')[0].label, 'Paris, France');
    assert.deepEqual(search('magic lake at nowhere'), []);
    assert.equal(search('44, -93')[0].kind, 'coordinate');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
