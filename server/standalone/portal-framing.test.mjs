import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPortalDocumentRequest,
  portalFramingPlugin,
  portalParentOrigins,
} from './portal-framing.js';
import { BROWSER_HEADERS } from '../../build/http-headers.js';

test('portal parents must be exact HTTPS origins', () => {
  assert.deepEqual(portalParentOrigins(''), []);
  assert.deepEqual(
    portalParentOrigins(
      ' https://www.control-text.com https://www.control-text.com ',
    ),
    ['https://www.control-text.com'],
  );
  for (const value of [
    '*',
    'https:',
    'null',
    'http://www.control-text.com',
    'https://*.framer.app',
    'https://www.control-text.com/',
    'https://abc@example.com',
    'https://www.control-text.com/worldview',
  ])
    assert.throws(() => portalParentOrigins(value), /exact HTTPS/);
});

test('only the opt-in root HTML can receive a framing exception', () => {
  assert.ok(
    isPortalDocumentRequest({ url: '/?embed=1&portal=1', method: 'GET' }),
  );
  assert.ok(
    isPortalDocumentRequest({ url: '/?portal=1&embed=1', method: 'HEAD' }),
  );
  for (const url of [
    '/',
    '/?embed=1',
    '/?portal=1',
    '/?embed=1&embed=1&portal=1',
    '/index.html?embed=1&portal=1',
    '/api/setup/status?embed=1&portal=1',
    '/assets/test.js?embed=1&portal=1',
    '//',
  ]) {
    assert.equal(isPortalDocumentRequest({ url, method: 'GET' }), false, url);
  }
  assert.equal(
    isPortalDocumentRequest({ url: '/?embed=1&portal=1', method: 'POST' }),
    false,
  );
});

test('portal framing preserves every other CSP directive and defaults to deny', () => {
  assert.equal(portalFramingPlugin('').configurePreviewServer, undefined);
  let use;
  portalFramingPlugin('https://www.control-text.com').configurePreviewServer({
    middlewares: {
      use: (fn) => {
        use = fn;
      },
    },
  });
  function headers(url) {
    const out = {};
    const res = {
      setHeader(k, v) {
        out[k.toLowerCase()] = v;
      },
    };
    use({ url, method: 'GET' }, res, () => {
      for (const [k, v] of Object.entries(BROWSER_HEADERS)) res.setHeader(k, v);
    });
    return out;
  }
  const regular = headers('/?embed=1'),
    portal = headers('/?embed=1&portal=1');
  assert.equal(regular['x-frame-options'], 'DENY');
  assert.equal(portal['x-frame-options'], undefined);
  assert.equal(
    portal['content-security-policy'].replace(
      'https://www.control-text.com',
      "'none'",
    ),
    regular['content-security-policy'],
  );
  assert.equal(
    portal['permissions-policy'],
    'camera=(), microphone=(), geolocation=()',
  );
  assert.equal(portal['x-content-type-options'], 'nosniff');
});
