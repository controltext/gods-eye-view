// Production hosts only built assets and the existing provider middleware.
// Never start Vite's development transformer, HMR, or credential-write tools.
import connect from 'connect';
import serveStatic from 'serve-static';
import { createServer } from 'node:http';
import { accessSync, constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  apiResponseHeadersPlugin,
  BROWSER_HEADERS,
} from '../../build/http-headers.js';
import {
  hostCheckPlugin,
  resolveAllowedHosts,
} from '../../build/allowedHosts.js';
import {
  isPortalDocumentRequest,
  portalFramingPlugin,
} from './portal-framing.js';
import { localProviderPlugins } from '../providers/local.js';
import { apiNotFoundPlugin } from './api-not-found.js';
import { googleTokenUnavailablePlugin } from './google-token-unavailable.js';
import { standaloneVoiceTools } from './voiceTools.js';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}
accessSync(new URL('../../dist/index.html', import.meta.url), constants.R_OK);

const middlewares = connect();
const httpServer = createServer(middlewares);
const allowedHosts = resolveAllowedHosts(process.env.GEV_ALLOWED_HOSTS);
const context = {
  middlewares,
  httpServer,
  config: { server: { allowedHosts }, preview: { allowedHosts } },
};
const tools = standaloneVoiceTools();
const plugins = [
  apiResponseHeadersPlugin(),
  // Railway health checker uses its own Host. This exception is health-only.
  {
    configurePreviewServer({ middlewares }) {
      middlewares.use((req, res, next) => {
        if (
          req.url !== '/healthz' ||
          !['GET', 'HEAD'].includes(req.method) ||
          req.headers.host?.toLowerCase().split(':')[0] !==
            'healthcheck.railway.app'
        )
          return next();
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store',
        });
        res.end('ok\n');
      });
    },
  },
  hostCheckPlugin(),
  ...localProviderPlugins({ realtime: { tools }, gemini: { tools } }),
  googleTokenUnavailablePlugin(),
  apiNotFoundPlugin(),
  portalFramingPlugin(),
];
for (const plugin of plugins) plugin.configurePreviewServer?.(context);

middlewares.use((req, res, next) => {
  for (const [name, value] of Object.entries(BROWSER_HEADERS))
    res.setHeader(name, value);
  if (req.url === '/healthz' && ['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(200, {
      'Content-Type': 'text/plain',
      'Cache-Control': 'no-store',
    });
    return res.end('ok\n');
  }
  next();
});
middlewares.use(
  serveStatic(dist, {
    dotfiles: 'deny',
    redirect: false,
    setHeaders(res) {
      // Root and Cesium assets are not necessarily content-addressed.
      res.setHeader(
        'Cache-Control',
        isPortalDocumentRequest(res.req) ? 'no-store' : 'no-cache',
      );
    },
  }),
);
middlewares.use((_req, res) => {
  res.writeHead(404, {
    'Content-Type': 'text/plain',
    'Cache-Control': 'no-store',
  });
  res.end('Not found\n');
});

// Railway private DNS advertises A and AAAA. Listening on :: with IPv4
// compatibility supports both, without adding a public backend domain.
httpServer.listen({ port, host: '::', ipv6Only: false }, () => {
  console.info(
    `[production] Serving built assets and providers on [::]:${port}`,
  );
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    httpServer.close();
    setTimeout(() => httpServer.closeAllConnections(), 8_000).unref();
  });
}
