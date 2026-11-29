import { build } from 'esbuild';
import { copyFile, cp, mkdir, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);
const pkg = dirname(require.resolve('cesium/package.json'));
const source = join(pkg, 'Build/Cesium');
const out = join(here, 'output');
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'vendor'), { recursive: true });
for (const f of ['index.html','portal.css','portal.mjs','worldview-search.mjs','worldview-region.mjs','worldview-regions.json','worldview-places.json','worldview-places.NOTICE.md']) {
  await copyFile(join(here, 'web', f), join(out, f));
}
for (const f of ['Assets','Workers','ThirdParty','Widgets']) {
  await cp(join(source, f), join(out, 'vendor', f), { recursive: true });
}
await build({
  entryPoints: [join(here, 'cesium.mjs')], outfile: join(out, 'vendor/index.js'),
  bundle: true, minify: true, platform: 'browser', format: 'esm', target: 'es2022',
  define: { CESIUM_BASE_URL: JSON.stringify('/vendor/') },
  legalComments: 'inline', logLevel: 'error',
});
await copyFile(join(pkg, 'LICENSE.md'), join(out, 'cesium-license.txt'));
await copyFile(join(here, '../../LICENSE'), join(out, 'upstream-license.txt'));
await copyFile(join(here, '../../THIRD_PARTY_NOTICES.md'), join(out, 'upstream-notices.txt'));
console.log('Isolated Worldview output:', (await readdir(out)).join(', '));
