import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';

// Positive copy boundary: public/ is never copied wholesale for this build.
// Vite's Cesium plugin separately stages its runtime (including Natural Earth).
const PUBLIC_ASSETS = [
  'icons', 'models', 'sprites', 'location.svg', 'logo.svg', 'manifest.webmanifest',
  'mic.svg', 'pin.svg', 'visual-presets.svg',
];
const STUBS = new Map([
  ['/src/layers/submarineCables/bundledSource.js', `
    export function createBundledCableSource() {
      return { label: 'Unavailable', async fetch() {
        throw new Error('Submarine cable data is not licensed for this release');
      } };
    }
  `],
  ['/src/data/bhoteKoshiFloodPath.js',
    'export const BHOTE_KOSHI_FLOOD_PATH = Object.freeze([]);'],
]);
export function worldviewPublicBuild() {
  let config;
  return {
    name: 'gev-worldview-public-build',
    apply: 'build',
    enforce: 'pre',
    configResolved(value) {
      config = value;
    },
    load(id) {
      const normalized = id.split('?')[0].replaceAll(sep, '/');
      for (const [suffix, module] of STUBS)
        if (normalized.endsWith(suffix)) return module;
    },
    writeBundle() {
      const out = resolve(config.root, config.build.outDir);
      mkdirSync(out, { recursive: true });
      for (const asset of PUBLIC_ASSETS) {
        const from = resolve(config.root, 'public', asset);
        if (!existsSync(from)) throw new Error(`Missing public release asset: ${asset}`);
        cpSync(from, resolve(out, asset), { recursive: true, verbatimSymlinks: true });
      }
      for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
        const dst = resolve(out, name);
        mkdirSync(dirname(dst), { recursive: true });
        cpSync(resolve(config.root, name), dst);
      }
    },
  };
}
