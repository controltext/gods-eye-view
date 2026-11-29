import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
const root = fileURLToPath(new URL('../../', import.meta.url));
const appPort = Number(process.env.GEV_SMOKE_APP_PORT || 17808);
const proxyPort = Number(process.env.GEV_SMOKE_PROXY_PORT || 17809);
const app4 = `http://127.0.0.1:${appPort}`;
const app6 = `http://[::1]:${appPort}`;
const backend = spawn(
  process.execPath,
  ['--max-old-space-size=256', 'server/standalone/production.mjs'],
  {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(appPort),
      GEV_ALLOWED_HOSTS: '127.0.0.1',
      GEV_KEY_SETUP_TRUSTED_PEERS: 'none',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  },
);
const proxy = createServer((req, res) => {
  // Model the existing public API restriction. The private backend checks are
  // tested separately below; keep this deny in the real Railway gateway.
  if (/^\/(?:api|mcp)(?:[/.?]|$)/i.test(req.url))
    return res.writeHead(403).end();
  const u = request(
    {
      host: '::1',
      port: appPort,
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        'x-forwarded-for': '192.0.2.1',
        'x-forwarded-proto': 'http',
      },
    },
    (upstream) => {
      res.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(res);
    },
  );
  u.on('error', () => res.writeHead(502).end());
  req.pipe(u);
});
const browserPath = process.argv[2] || process.env.PUPPETEER_EXECUTABLE_PATH;
let browser;
try {
  await new Promise((resolve, reject) => {
    backend.once('error', reject);
    backend.once('exit', (code) => reject(new Error('backend exit ' + code)));
    backend.stdout.on('data', (data) => {
      process.stdout.write(data);
      if (data.toString().includes('Serving built assets')) resolve();
    });
  });
  await new Promise((resolve) => proxy.listen(proxyPort, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${proxyPort}`;
  const check = async (url, status, headers = {}, method = 'GET') => {
    const r = await new Promise((resolve, reject) => {
      request(url, { headers, method }, (incoming) => {
        const chunks = [];
        incoming.on('data', (b) => chunks.push(b));
        incoming.on('end', () =>
          resolve(
            new Response(Buffer.concat(chunks), {
              status: incoming.statusCode,
              headers: incoming.headers,
            }),
          ),
        );
        incoming.on('error', reject);
      })
        .on('error', reject)
        .end();
    });
    assert.equal(r.status, status, url);
    return r;
  };
  await check(app4 + '/healthz', 200);
  await check(app6 + '/healthz', 200);
  await check(app4 + '/healthz', 200, { host: 'healthcheck.railway.app' });
  await check(app4 + '/', 403, { host: 'healthcheck.railway.app' });
  await check(base + '/', 403, { host: 'example.invalid' });
  const home = await check(base + '/', 200);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(
    home.headers
      .get('content-security-policy')
      .includes("frame-ancestors 'none'"),
  );
  const html = await home.text();
  assert.doesNotMatch(html, /@vite\/client|\/src\/main\.js/);
  const js = await check(
    base + html.match(/type="module" crossorigin src="([^"]+)"/)[1],
    200,
  );
  assert.match(js.headers.get('content-type'), /javascript/);
  await check(base + '/cesium/Widgets/widgets.css', 200);
  const sameSite = {
    host: '127.0.0.1',
    origin: 'https://127.0.0.1',
    'x-forwarded-proto': 'https',
    'x-forwarded-for': '192.0.2.1',
    'sec-fetch-site': 'same-origin',
  };
  const api = await check(app4 + '/api/layer-counts', 200, sameSite);
  assert.equal(
    api.headers.get('content-security-policy'),
    "default-src 'none'; sandbox",
  );
  assert.ok(Array.isArray((await api.json()).counts));
  await check(app4 + '/api/layer-counts', 403, {
    ...sameSite,
    origin: 'https://example.invalid',
    'sec-fetch-site': 'cross-site',
  });
  await check(app4 + '/api/realtime/token', 403, sameSite, 'POST');
  await check(app4 + '/api/setup/keys', 404, sameSite, 'POST');
  const unknown = await check(app4 + '/api/does-not-exist', 404);
  await check(base + '/api/layer-counts', 403);
  await check(base + '/api/setup/keys', 403, {}, 'POST');
  await check(base + '/mcp', 403);
  assert.match(unknown.headers.get('content-type'), /application\/json/);
  for (const path of [
    '/@vite/client',
    '/src/main.js',
    '/assets/does-not-exist.js',
    '/.env',
    '/mcp',
  ])
    await check(app4 + path, 404);
  console.log(
    'PASS: both IP families, health, Host policy, static MIME/CSP, API gates and excluded dev routes',
  );
  browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: [
      ...(process.env.GEV_SMOKE_NO_SANDBOX === '1'
        ? ['--no-sandbox', '--disable-setuid-sandbox']
        : []),
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });
  const page = await browser.newPage();
  const localErrors = [];
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('response', (r) => {
    if (r.url().startsWith(base) && r.status() >= 400)
      localErrors.push([new URL(r.url()).pathname, r.status()]);
  });
  await page.goto(base + '/', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  let ready;
  try {
    await page.waitForFunction(
      () => {
        const l = document.querySelector('#loading-screen');
        return (
          (l?.classList.contains('hidden') ||
            l?.hidden ||
            (l &&
              (getComputedStyle(l).display === 'none' ||
                getComputedStyle(l).visibility === 'hidden'))) &&
          !!document.querySelector('canvas')
        );
      },
      { timeout: 60000 },
    );
    ready = true;
  } catch (e) {
    ready = false;
  }
  const state = await page.evaluate(() => ({
    title: document.title,
    canvas: document.querySelectorAll('canvas').length,
    loader: document.querySelector('.loader-status')?.textContent,
    loaderClass: document.querySelector('#loading-screen')?.className,
    buttons: document.querySelectorAll('button').length,
  }));
  console.log(
    JSON.stringify({ ready, state, pageErrors, localErrors }, null, 2),
  );
  assert.equal(ready, true, 'browser app did not leave the loading screen');
  const dismiss = await page.$(
    '#first-run-launcher.visible [data-first-run-dismiss]',
  );
  if (dismiss) {
    await dismiss.click();
    await page.waitForFunction(
      () => !document.querySelector('#first-run-launcher.visible'),
      { timeout: 5000 },
    );
    console.log('PASS: dismissed the first-run dialog through the browser UI');
  }
  assert.ok(await page.$('#data-panel'), 'map layer controls are present');

  assert.deepEqual(pageErrors, [], 'unhandled browser errors');
  assert.equal(
    localErrors.some(([p, s]) => s >= 500 && !p.startsWith('/api/')),
    false,
    '5xx fetching browser assets',
  );
} finally {
  await browser?.close();
  proxy.close();
  backend.kill('SIGTERM');
}
