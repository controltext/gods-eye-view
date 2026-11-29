import assert from 'node:assert/strict';
import { createServer as makeTls } from 'node:https';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createOriginalWorldviewServer } from '../../server/standalone/worldview/serve.mjs';

const chrome = process.env.CHROME_BIN;
const certPath = process.env.WORLDVIEW_TEST_CERT;
const keyPath = process.env.WORLDVIEW_TEST_KEY;
if (!chrome || !certPath || !keyPath) throw Error('Set CHROME_BIN, WORLDVIEW_TEST_CERT and WORLDVIEW_TEST_KEY for local QA');
const puppeteer = createRequire(import.meta.url)('puppeteer');
const tls = {cert:await readFile(certPath),key:await readFile(keyPath)};
let appOrigin;
const framePage = (req, res) => {
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}iframe{width:100%;height:95dvh;border:0}</style><iframe title="Worldview" src="${appOrigin}/portal" sandbox="allow-scripts allow-same-origin" allow="camera 'none'; microphone 'none'; geolocation 'none'" referrerpolicy="no-referrer"></iframe>`);
};
const listen = async server => {server.listen(0,'127.0.0.1');await once(server,'listening');return server.address().port;};
const parent = makeTls(tls,framePage), unlisted = makeTls(tls,framePage);
const parentOrigin = 'https://127.0.0.1:'+await listen(parent);
const deniedOrigin = 'https://127.0.0.1:'+await listen(unlisted);
const privateApp = await createOriginalWorldviewServer({env:{GEV_PORTAL_PARENT_ORIGINS:parentOrigin}});
appOrigin = 'http://127.0.0.1:'+await listen(privateApp);
const args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-certificate-errors','--no-proxy-server'];
const browser=await puppeteer.launch({executablePath:chrome,args});
const widths=process.env.WORLDVIEW_TEST_WIDTHS?.split(',').map(Number) ?? [1100,390];
try {
  for(const width of widths){
    const p=await browser.newPage();
    const ext=[], errors=[], cspErrors=[], api=[], saw=[];
    p.on('pageerror',e=>errors.push(String(e).slice(0,420)));
    p.on('console',m=>{if(m.type()==='error' && /Content Security Policy|EvalError/i.test(m.text()) && cspErrors.length<16)cspErrors.push(m.text().slice(0,360));});
    p.on('response',response=>{
      const u=response.url();
      if(/^https?:/.test(u) && !u.startsWith(appOrigin) && !u.startsWith(parentOrigin))ext.push(new URL(u).origin);
      if(u.startsWith(appOrigin+'/api/'))api.push({path:new URL(u).pathname,status:response.status()});
      if(u.startsWith(appOrigin+'/worldview-fonts/'))saw.push({path:new URL(u).pathname,status:response.status()});
    });
    await p.setViewport({width,height:760,isMobile:width<500,hasTouch:width<500,deviceScaleFactor:1});
    await p.goto(parentOrigin,{waitUntil:'domcontentloaded',timeout:35_000});
    const f=await(await p.waitForSelector('iframe')).contentFrame();
    try {
      await f.waitForFunction(()=>window.__godsEyeView && document.querySelector('#loading-screen')?.classList.contains('hidden'),{timeout:26_000});
      assert.equal(new URL(f.url()).search,'?embed=1&portal=1');
      const original=await f.evaluate(()=>({
        title:document.title,
        portal:document.body.classList.contains('ui-portal'),
        clean:document.body.classList.contains('ui-embed'),
        canvas:document.querySelectorAll('canvas').length,
        hud:!!document.querySelector('#intel-hud'),
        sources:!!document.querySelector('#left-panel-stack'),
        setup:!!document.querySelector('#key-setup,#gev-voice-control'),
        font:document.fonts.check('400 20px "Material Symbols Outlined"'),
        map:__godsEyeView.mapStackController.getActiveId(),
      }));
      assert.ok(original.portal&&!original.clean&&original.canvas>0&&original.hud&&original.sources&&!original.setup);
      assert.equal(original.map,'natural-earth');
      await f.waitForSelector('#gev-omnibar-input',{visible:true});
      const city=width<500?'São Paulo':'Minneapolis';
      const target=width<500?-23.557:44.982;
      await f.type('#gev-omnibar-input',city);
      await f.waitForFunction(city=>document.querySelector('#gev-omnibar-list')?.innerText.includes(city),{timeout:12_000},city);
      await f.focus('#gev-omnibar-input');
      await p.keyboard.press('Enter');
      await f.waitForFunction(lat=>Math.abs(__godsEyeView.viewer.camera.positionCartographic.latitude*180/Math.PI-lat)<.5,{timeout:24_000},target);
      const landed=await f.evaluate(()=>{
        const c=__godsEyeView.viewer.camera.positionCartographic;
        return [c.latitude*180/Math.PI,c.longitude*180/Math.PI,c.height];
      });
      let quake = null;
      if (width >= 500) {
        const toggle = '[data-layer-id="earthquakes"] .data-toggle-btn';
        const info = await f.$eval(toggle, el=>({disabled:el.getAttribute('aria-disabled'),box:el.getBoundingClientRect().toJSON()}));
        assert.equal(info.disabled,'false');
        // The original Omnibar recognizes the same layer toggle action
        // as its Data Layers rail, including while the rail is collapsed.
        await f.focus('#gev-omnibar-input');
        await p.keyboard.down('Control');
        await p.keyboard.press('A');
        await p.keyboard.up('Control');
        await f.type('#gev-omnibar-input','show earthquake data layer');
        const [feed] = await Promise.all([
          p.waitForResponse(res=>res.url()===appOrigin+'/api/public/v1/earthquakes',{timeout:24_000}),
          p.keyboard.press('Enter'),
        ]);
        assert.equal(feed.status(),200);
        const snapshot = await feed.json();
        assert.equal(snapshot.unavailable,false);
        assert.ok(snapshot.features?.length>0);
        assert.match(snapshot.coverage,/past 24 hours/);
        const rendered = () => {
          const row=__godsEyeView.dataManager.getAll().find(x=>x.id==='earthquakes');
          return row?.enabled && row.stats?.count>0 && !row.stats.error
            ? {count:row.stats.count,lastUpdate:row.stats.lastUpdate} : null;
        };
        await f.waitForFunction(rendered,{timeout:14000});
        quake = { count:snapshot.features.length, source:snapshot.source,
          timestamp:snapshot.observedAt, rendered:await f.evaluate(rendered) };
      }
      assert.deepEqual(ext,[]);
      assert.deepEqual(errors,[]);
      assert.ok(saw.some(x=>x.path.endsWith('.woff2')&&[200,304].includes(x.status)));
      console.log(JSON.stringify({width,city,landed,original,api,quake,ext,cspErrors,fontRequests:saw}));
    } catch(e) {
      console.error(JSON.stringify({width,iframeUrl:f.url(),api,ext,errors,cspErrors,fonts:saw,body:await f.evaluate(()=>document.body?.innerText.slice(0,1100)).catch(()=>null)}));
      throw e;
    } finally { await p.close(); }
  }
  const blocked=await browser.newPage();await blocked.goto(deniedOrigin,{waitUntil:'load'});
  assert.ok(!blocked.frames().some(f=>f.url().includes('?embed=1&portal=1')));
  await blocked.close();
} finally {await browser.close();for(const s of [parent,unlisted,privateApp]){s.closeAllConnections();s.close();}}
