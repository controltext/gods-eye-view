import test from 'node:test';
import assert from 'node:assert/strict';
import { inViewport, rankAtHeight, simplifyBorder } from './portalGazetteer.js';

test('label culling respects an ordinary and date-line-crossing camera rectangle', () => {
  const plain = { west: -120, east: -60, south: 25, north: 50 };
  assert.equal(inViewport(44.98, -93.25, plain), true);
  assert.equal(inViewport(35.69, 139.75, plain), false);
  const crossing = { west: 165, east: -165, south: -55, north: 55 };
  assert.equal(inViewport(-36.84, 174.76, crossing), true);
  assert.equal(inViewport(-18.14, -178.42, crossing), true);
  assert.equal(inViewport(0, 0, crossing), false);
  assert.equal(inViewport(57, 178, crossing), false);
});
test('regional zoom admits additional populated places', () => {
  assert.deepEqual([23e6, 8e6, 2e6, .5e6].map(rankAtHeight),[2,4,6,10]);
});
test('border thinning keeps a closed ring and drops unusable islands', () => {
  const source = [[1,1],[1.01,1.01],[1.4,1],[1.6,1.3],[1.6,1.8],[1.4,1.8],[1,1.3]];
  const line = simplifyBorder(source);
  assert.equal(line[0],line.at(-1));
  assert.ok(line.length <= source.length);
  assert.equal(simplifyBorder(source.slice(0,3)),null);
});
