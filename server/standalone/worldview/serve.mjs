// Public review process for the original compiled app. Do not mount the
// workstation provider registry, credential writer, local device or MCP APIs.
import connect from 'connect';
import serveStatic from 'serve-static';
import { createServer } from 'node:http';
import { access } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { portalParentOrigins } from '../portal-framing.js';
import { createPublicFeeds } from './feeds.js';

const dist = fileURLToPath(new URL('../../../dist/', import.meta.url));
const frameRoute = '/?embed=1&portal=1';
const routes = new Map([
  ['/api/public/v1/earthquakes', 'earthquakes'],
]);
const permissions = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()';
const safePath = /^\/[A-Za-z0-9_./~-]{0,240}$/;
export function publicPolicy(ancestors) {
  return [
    "default-src 'none'",
    "script-src 'self' blob: 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "connect-src 'self' blob: data:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "manifest-src 'self'",
    'frame-ancestors ' + (ancestors.length ? ancestors.join(' ') : "'none'"),
  ].join('; ');
}
export async function createOriginalWorldviewServer({
  root = dist, env = process.env, feeds = createPublicFeeds(), clock = Date.now,
  standaloneLimit = 90,
} = {}) {
  await access(new URL('index.html', pathToFileURL(root.endsWith('/') ? root : root + '/')));
  const configuredAncestor = env.GEV_PORTAL_PARENT_ORIGINS || env.WORLDVIEW_FRAMER_PREVIEW_ORIGIN || '';
  const ancestor = portalParentOrigins(configuredAncestor);
  const app = connect();
  let budget = { count: 0, until: 0 };
  app.use(async (req, res, next) => {
    const raw = req.url ?? '';
    const exactFrame = raw === frameRoute;
    const path = raw.split('?', 1)[0];
    const get = req.method === 'GET' || req.method === 'HEAD';
    const allowedFrame = exactFrame && get && ancestor.length > 0;
    const api = /^\/api(?:\/|\.|$)/i.test(path);
    if (!['localhost','127.0.0.1'].includes(req.headers.host?.split(':')[0])) {
      res.writeHead(403, {'Content-Type':'text/plain', 'Cache-Control':'no-store'});
      return res.end('Not available');
    }
    res.setHeader('Content-Security-Policy', api ? "default-src 'none'; sandbox" : publicPolicy(allowedFrame ? ancestor : []));
    res.setHeader('Permissions-Policy', permissions);
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    if (!allowedFrame) res.setHeader('X-Frame-Options', 'DENY');
    const send = (status, body, headers = {}) => {
      res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', ...headers});
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
    };
    if (!safePath.test(path) || path.includes('..') || path.includes('//')) return send(404, {error:'Not found'});
    if (req.headers['transfer-encoding'] || (req.headers['content-length'] && req.headers['content-length'] !== '0'))
      return send(400, {error:'No request body allowed'}, {Connection:'close'});
    if (api) {
      if (!routes.has(raw)) return send(404, {error:'Not found'});
      if (req.method !== 'GET') return send(405, {error:'Method not allowed'}, {Allow:'GET'});
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
        return send(403, {error:'Cross-origin data access disabled'});
      const now = clock();
      if (now >= budget.until) budget = {count:0,until:now+60_000};
      if (budget.count >= standaloneLimit) return send(429, {error:'Rate limited'},
        {'Retry-After':String(Math.max(1,Math.ceil((budget.until-now)/1000)))});
      ++budget.count;
      try {
        const data = await feeds[routes.get(raw)]();
        if (!res.destroyed) return send(data.unavailable ? 503 : 200, data, data.unavailable ? {'Retry-After':'60'} : {});
      } catch {
        if (!res.destroyed) return send(503, {error:'Feed unavailable'}, {'Retry-After':'60'});
      }
      return;
    }
    if (!get) return send(405, {error:'Method not allowed'}, {Allow:'GET, HEAD'});
    if (raw === '/healthz') return send(200, {ok:true});
    if (raw === '/portal' || raw === '/') {
      res.writeHead(302, {'Cache-Control':'no-store','Location':frameRoute});
      return res.end();
    }
    if (path === '/mcp' || path.startsWith('/mcp/') || path === '/index.html' || path.endsWith('.map')) return send(404, {error:'Not found'});
    if (path === '/' && raw !== '/' && !exactFrame) return send(404, {error:'Not found'});
    next();
  });
  app.use(serveStatic(root, {
    dotfiles:'deny', redirect:false,
    setHeaders(res) {
      res.setHeader('Cache-Control', res.req.url.split('?',1)[0] === '/' ? 'no-store' : 'no-cache');
    },
  }));
  app.use((_req,res) => {
    res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
    res.end('Not found');
  });
  const server = createServer({maxHeaderSize:8192,requestTimeout:15_000,headersTimeout:10_000},app);
  server.maxRequestsPerSocket = 150;
  server.keepAliveTimeout = 5_000;
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.WORLDVIEW_LOCAL_PORT ?? 8181);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid local port');
  const server = await createOriginalWorldviewServer();
  server.listen(port,'127.0.0.1',() => console.info('Original Worldview private listener ready'));
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal,() => {
    server.close();
    setTimeout(() => server.closeAllConnections(),5_000).unref();
  });
}
