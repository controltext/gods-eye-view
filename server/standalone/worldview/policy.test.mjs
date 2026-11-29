import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOriginalWorldviewServer } from './serve.mjs';

const preview = 'https://example-review.framer.app';
const portal = '/?embed=1&portal=1';
const quake = '/api/public/v1/earthquakes';
const alerts = '/api/public/v1/alerts';
async function setup(t, opts = {}) {
  const root = await mkdtemp(join(tmpdir(), 'worldview-original-policy-'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>Test original HTML route</title>');
  await writeFile(join(root, 'static.js'), '/* test static */');
  let calls = [];
  const server = await createOriginalWorldviewServer({
    root,
    env:{ GEV_PORTAL_PARENT_ORIGINS: preview },
    feeds:{
      earthquakes:async()=>{calls.push('earthquakes');return {schemaVersion:1,unavailable:false,features:[]};},
      alerts:async()=>{calls.push('alerts');return {schemaVersion:1,unavailable:true,features:[]};},
    },
    ...opts,
  });
  server.listen(0, '127.0.0.1'); await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();server.close();await rm(root,{recursive:true});});
  const base = 'http://127.0.0.1:'+server.address().port;
  return {calls, get:(path, options = {})=>new Promise((resolve,reject)=>{
    const req=request(base+path,{...options,headers:{Host:'localhost',...options.headers}},res=>{
      res.resume();res.on('end',()=>resolve({status:res.statusCode,headers:new Headers(res.headers)}));
    });
    req.on('error',reject);req.end();
  })};
}
test('staging launch and fallback reach exact original document, no broad framing or permissions',async t=>{
  const {get}=await setup(t);
  for (const p of ['/portal','/']) {
    const r=await get(p);
    assert.equal(r.status,302); assert.equal(r.headers.get('location'),portal);
    assert.equal(r.headers.get('x-frame-options'),'DENY');
  }
  const r=await get(portal);
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(r.headers.get('x-frame-options'),null);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors https:\/\/example-review\.framer\.app$/);
  assert.match(r.headers.get('permissions-policy'),/camera=\(\), microphone=\(\), geolocation=\(\)/);
  assert.equal(r.headers.get('referrer-policy'),'no-referrer');
  assert.match(r.headers.get('x-robots-tag'),/noindex/);
  for(const path of ['/index.html','/?embed=1','/?embed=1&portal=1&other=yes','/other','/static.js']){
    const r=await get(path);
    assert.equal(r.headers.get('x-frame-options'),'DENY');
    assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'$/);
  }
});
test('api deny defaults, only the exact keyless feed, no query options or caller-controlled routing',async t=>{
  const {get,calls}=await setup(t);const r=await get(quake,{headers:{'Sec-Fetch-Site':'same-origin'}});
  assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),null);
  assert.equal(r.headers.get('content-security-policy'),"default-src 'none'; sandbox");
  assert.equal((await get(alerts)).status,404);
  for(const p of ['/api','/api/setup','/api/providers','/api/geocode','/api/realtime/token','/api/vessels','/mcp',quake+'?extra=1',quake+'/'])
    assert.equal((await get(p)).status,404,p);
  assert.equal((await get(quake,{method:'POST'})).status,405);
  assert.equal((await get(quake,{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
  assert.deepEqual(calls,['earthquakes']);
});
test('rate limit is independent of caller forwarding fields and rejects unknown Host',async t=>{
  let clock=1;const {get}=await setup(t,{clock:()=>clock,standaloneLimit:2});
  assert.equal((await get(quake,{headers:{'X-Real-IP':'192.0.2.1'}})).status,200);
  assert.equal((await get(quake,{headers:{'X-Real-IP':'192.0.2.2'}})).status,200);
  assert.equal((await get(quake,{headers:{'X-Real-IP':'192.0.2.3'}})).status,429);
  assert.equal((await get(portal,{headers:{Host:'unrecognized.invalid'}})).status,403);
  clock=60001;assert.equal((await get(quake)).status,200);
});
