import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPilotFeeds } from './feeds.js';

const portalRoot = fileURLToPath(new URL('../../deployment/worldview-pilot/output/', import.meta.url));
const type = {
  '.html':'text/html; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg', '.gif':'image/gif', '.svg':'image/svg+xml', '.webp':'image/webp',
  '.ktx2':'image/ktx2', '.xml':'application/xml', '.wasm':'application/wasm',
  '.md':'text/plain; charset=utf-8', '.txt':'text/plain; charset=utf-8',
};
const safePath = /^\/[A-Za-z0-9_./-]{0,230}$/;
const routing = new Map([['/api/public/v1/earthquakes','earthquakes'],['/api/public/v1/alerts','alerts']]);
// Require one branch-specific Framer hostname, not an origin list or wildcard.
const framerBranchOrigin = /^https:\/\/[a-z0-9][a-z0-9-]{0,45}--[a-z0-9][a-z0-9-]{0,32}\.framer\.app$/;

export function buildLimiter({ limit = 90, windowMs = 60000, now = Date.now } = {}) {
  let bucket = null;
  return () => {
    const current = now();
    if (!bucket || current >= bucket.until) bucket = { until: current + windowMs, used: 0 };
    if (bucket.used >= limit) return Math.max(1, Math.ceil((bucket.until - current) / 1000));
    bucket.used++;
    return 0;
  };
}
async function loadAssets(root) {
  const assets = new Map();
  async function walk(folder, prefix) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const key = prefix + '/' + entry.name;
      if (entry.isSymbolicLink() || !safePath.test(key)) throw Error('Unexpected pilot build entry');
      const absolute = join(folder, entry.name);
      if (entry.isDirectory()) await walk(absolute, key);
      else if (entry.isFile() && Object.hasOwn(type, extname(key)))
        assets.set(key, [absolute, (await stat(absolute)).size]);
    }
  }
  await walk(root, '');
  if (!assets.has('/index.html')) throw Error('Pilot assets missing; run build.mjs first');
  return assets;
}
function policy(reqPath, previewOrigin) {
  const ancestor = reqPath === '/portal' && previewOrigin ? previewOrigin : "'none'";
  return {
    'Content-Security-Policy':
      "default-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; " +
      "script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; " +
      "font-src 'self'; frame-src 'none'; frame-ancestors " + ancestor,
    ...(ancestor === "'none'" ? {'X-Frame-Options':'DENY'} : {}),
    'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    'X-Robots-Tag':'noindex, nofollow, noarchive',
  };
}
export async function createPilotServer({
  root = portalRoot, feeds = createPilotFeeds(), env = process.env,
  limitFeeds = buildLimiter(), localPreviewOrigin,
} = {}) {
  const configured = env.WORLDVIEW_FRAMER_PREVIEW_ORIGIN || localPreviewOrigin;
  const previewOrigin = framerBranchOrigin.test(configured || '') ? configured :
    (!env.WORLDVIEW_FRAMER_PREVIEW_ORIGIN && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(localPreviewOrigin || '')) ? localPreviewOrigin : null;
  const assets = await loadAssets(root);
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 12000, headersTimeout: 9000 },
    async (req, res) => {
      const path = req.url ?? '';
      const respond = (code, data, format = 'application/json; charset=utf-8', headers = {}) => {
        res.writeHead(code, { 'Cache-Control':'no-store', 'Content-Type':format, ...headers });
        res.end(req.method === 'HEAD' ? undefined : data);
      };
      const json = (code, data, headers) => respond(code, JSON.stringify(data), undefined, headers);
      for (const [name, value] of Object.entries(policy(path, previewOrigin))) res.setHeader(name, value);
      if (!safePath.test(path) || path.includes('..') || path.includes('//'))
        return json(404, { error:'not found' });
      if (req.headers['transfer-encoding'] || (req.headers['content-length'] && req.headers['content-length'] !== '0'))
        return json(400, { error:'request body not accepted' }, { Connection:'close' });
      if (path === '/healthz' && (req.method === 'GET' || req.method === 'HEAD'))
        return json(200, { ok:true });
      if (routing.has(path)) {
        if (req.method !== 'GET') return json(405, { error:'method not allowed' }, { Allow:'GET' });
        if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
          return json(403, { error:'not available cross-origin' });
        const wait = limitFeeds();
        if (wait) return json(429, { error:'rate limited' }, { 'Retry-After':String(wait) });
        try {
          const result = await feeds[routing.get(path)]();
          if (!res.destroyed) return json(result.unavailable ? 503 : 200, result, result.unavailable ? { 'Retry-After':'60' } : {});
        } catch {
          if (!res.destroyed) return json(503, { error:'feed unavailable' }, { 'Retry-After':'60' });
        }
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD')
        return json(405, { error:'method not allowed' }, { Allow:'GET, HEAD' });
      const key = path === '/' || path === '/portal' ? '/index.html' : path;
      if (path === '/index.html' || !assets.has(key)) return json(404, { error:'not found' });
      const [target, size] = assets.get(key);
      res.writeHead(200, {
        'Content-Type':type[extname(key)], 'Content-Length':size,
        'Cache-Control':key === '/index.html' ? 'no-store' : 'public, max-age=900',
      });
      if (req.method === 'HEAD') return res.end();
      const stream = createReadStream(target);
      stream.on('error', () => res.destroy());
      res.once('close', () => stream.destroy());
      stream.pipe(res);
    });
  server.maxRequestsPerSocket = 150;
  server.keepAliveTimeout = 5000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.WORLDVIEW_LOCAL_PORT ?? 8081);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid local port');
  const server = await createPilotServer();
  server.listen(port, '127.0.0.1', () => console.log('Worldview private listener ready'));
}
