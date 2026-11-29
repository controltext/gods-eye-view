import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createPilotServer, buildLimiter } from '../../../server/pilot/serve.mjs';

const preview = 'https://example-project--worldview-a1b2c3.framer.app';
const routes = ['/api/public/v1/earthquakes','/api/public/v1/alerts'];
async function serve(t, options) {
  const server = await createPilotServer(options);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:'+server.address().port;
  return (path, init) => fetch(base+path, init);
}
const good = { schemaVersion:1, features:[], unavailable:false };

test('exact staging document and canonical origin only; permissions and CSP hold', async t => {
  const get = await serve(t,{env:{WORLDVIEW_FRAMER_PREVIEW_ORIGIN:preview}});
  const portal = await get('/portal');
  assert.equal(portal.status,200);
  assert.ok(portal.headers.get('content-security-policy').endsWith('frame-ancestors '+preview));
  assert.ok(!portal.headers.has('x-frame-options'));
  assert.match(portal.headers.get('permissions-policy'),/camera=\(\), microphone=\(\), geolocation=\(\)/);
  assert.equal(portal.headers.get('cache-control'),'no-store');
  for (const path of ['/', '/portal?test=1', '/index.html', '/healthz']) {
    const response = await get(path);
    assert.equal(response.headers.get('x-frame-options'),'DENY');
    assert.ok(response.headers.get('content-security-policy').endsWith("frame-ancestors 'none'"));
  }
});
test('missing, public domain, wildcard and directive injection are not valid staging parents', async t => {
  for (const value of ['', 'https://www.control-text.com', 'https://*.framer.app', preview+'; script-src *']) {
    const get = await serve(t,{env:{WORLDVIEW_FRAMER_PREVIEW_ORIGIN:value}});
    const portal = await get('/portal');
    assert.equal(portal.headers.get('x-frame-options'),'DENY');
  }
});
test('fixed feeds, methods and no argument/body; protected paths are absent', async t => {
  const calls = [];
  const get = await serve(t,{env:{},feeds:{
    earthquakes:async()=>{calls.push('earthquakes');return good;},
    alerts:async()=>{calls.push('alerts');return {...good,unavailable:true};},
  }});
  const earthquake = await get(routes[0],{headers:{'Sec-Fetch-Site':'same-origin'}});
  assert.equal(earthquake.status,200);
  assert.equal(earthquake.headers.get('cache-control'),'no-store');
  assert.equal(earthquake.headers.get('access-control-allow-origin'),null);
  assert.deepEqual(await earthquake.json(),good);
  const alerts = await get(routes[1]);
  assert.equal(alerts.status,503);
  assert.equal(alerts.headers.get('retry-after'),'60');
  for (const path of ['/api','/api/geocode','/api/setup','/api/providers','/mcp','/setup','/health',
    '/assets/cable-geo-i2PzBJi6.json','/assets/landing-point-geo-CiAWPhfe.json',
    '/events/bhote-koshi-2026/pre.webp', routes[0]+'?url=https%3A%2F%2Fexample.com',
    routes[0]+'/', '/api/public/v1/%65arthquakes']) assert.equal((await get(path)).status,404,path);
  for (const method of ['HEAD','POST','OPTIONS']) assert.equal((await get(routes[0],{method})).status,405);
  assert.equal((await get(routes[0],{method:'POST',body:'private'})).status,400);
  for (const origin of ['cross-site','same-site','none']) assert.equal((await get(routes[0],{headers:{'Sec-Fetch-Site':origin,'Origin':'https://other.example'}})).status,403);
  assert.deepEqual(calls,['earthquakes','alerts']);
});
test('shared and bounded request budget cannot be bypassed by caller headers', async t => {
  let time = 0;
  const budget = buildLimiter({limit:2, windowMs:60000, now:()=>time});
  const get = await serve(t,{env:{},limitFeeds:budget,feeds:{earthquakes:async()=>good,alerts:async()=>good}});
  assert.equal((await get(routes[0],{headers:{'X-Real-IP':'198.51.100.1'}})).status,200);
  assert.equal((await get(routes[1],{headers:{'X-Real-IP':'198.51.100.2'}})).status,200);
  const limited = await get(routes[0],{headers:{'X-Real-IP':'198.51.100.3'}});
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('retry-after'),'60');
  time = 60001;
  assert.equal((await get(routes[0])).status,200);
});
