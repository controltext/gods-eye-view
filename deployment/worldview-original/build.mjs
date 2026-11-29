// Only this deployment path uses the separate public artifact filter.
import { build } from 'vite';
process.env.GEV_WORLDVIEW_PUBLIC_BUILD = '1';
await build({ build: { reportCompressedSize: false } });
await import('./localize-fonts.mjs');
