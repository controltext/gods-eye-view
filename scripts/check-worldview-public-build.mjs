import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve(process.argv[2] ?? 'dist');
function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Unexpected public symlink: ${path}`);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}
const denyPath = /bhote[-_]?koshi|cable-geo|landing-point-geo|quebec-cameras\.json/i;
const denyContent = [
  /World_Imagery\/MapServer/i,
  /submarinecablemap\.com\/api\//i,
  /\[\s*85\.48476\s*,\s*28\.33255\s*\]/,
  /85\.48353\s*,\s*28\.33308/,
  /85\.48231\s*,\s*28\.33279/,
  /10300100C86CED00|B040001100881410/,
];
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex');
const assets = [
  'public/events/bhote-koshi-2026/pre.webp',
  'public/events/bhote-koshi-2026/post.webp',
  'public/events/bhote-koshi-2026/event.json',
  'src/data/local_data/telegeography_submarine_cables/cable-geo.json',
  'src/data/local_data/telegeography_submarine_cables/landing-point-geo.json',
];
const originalHashBySize = new Map(assets.map((name) => {
  const bytes = readFileSync(new URL(`../${name}`, import.meta.url));
  return [bytes.length, hash(bytes)];
}));
const required = new Set([
  'index.html', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
  'cesium/Cesium.js',
  'cesium/Assets/Textures/NaturalEarthII/tilemapresource.xml',
]);
const hits = [];
let nasa = false;
for (const file of walk(root)) {
  const name = relative(root, file).replaceAll('\\', '/');
  required.delete(name);
  if (denyPath.test(name)) hits.push(`unapproved path: ${name}`);
  const suspectHash = originalHashBySize.get(statSync(file).size);
  if (suspectHash && hash(readFileSync(file)) === suspectHash)
    hits.push(`unapproved file bytes: ${name}`);
  // The explicit vendor build is unchanged; it contains ArcGIS provider
  // class defaults. The app chunks must not instantiate them publicly.
  if (!/\.(?:html|js|json|map|css)$/i.test(name) || name.startsWith('cesium/')) continue;
  const content = readFileSync(file, 'utf8');
  for (const marker of denyContent)
    if (marker.test(content)) hits.push(`${name}: ${marker}`);
  if (name.startsWith('assets/') && content.includes('BlueMarble_ShadedRelief_Bathymetry'))
    nasa = true;
}
if (!nasa) hits.push('missing NASA Blue Marble application provider');
for (const name of required) hits.push(`missing required release asset: ${name}`);
if (hits.length) {
  console.error(hits.join('\n'));
  process.exitCode = 1;
} else console.log('Worldview distribution rights checks passed');
