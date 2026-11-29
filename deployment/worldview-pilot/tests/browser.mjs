import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer';
import { createPilotServer } from '../../../server/pilot/serve.mjs';
const out = process.env.WORLDVIEW_TEST_ARTIFACTS;
const liveEdge = process.env.WORLDVIEW_TEST_EDGE;
const listen = async (s) => {
  s.listen(0,'127.0.0.1'); await once(s,'listening'); return 'http://127.0.0.1:'+s.address().port;
};
const iframeAttrs = 'sandbox="allow-scripts allow-same-origin" allow="camera \'none\'; microphone \'none\'; geolocation \'none\'" referrerpolicy="no-referrer"';
let pilotBase;
const parent = (pagePath) => http.createServer((_, res) => {
  res.writeHead(200, {'Content-Type':'text/html'});
  res.end('<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}iframe{width:100%;height:90vh;border:0}</style><iframe title="Worldview" '+iframeAttrs+' src="'+pilotBase+pagePath+'"></iframe>');
});
const approved = parent('/portal');
const allowed = await listen(approved);
const denied = parent('/portal');
const deniedBase = await listen(denied);
const standaloneDenied = parent('/');
const ownServer = await createPilotServer({env:{}, localPreviewOrigin:allowed});
pilotBase = await listen(ownServer);
const standaloneDeniedBase = await listen(standaloneDenied);
const args = ['--no-sandbox','--disable-setuid-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage','--window-size=1370,880'];
const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN || '/usr/bin/chromium', args});
const report = {};
try {
  if (out) await mkdir(out,{recursive:true});
  const page = await browser.newPage();
  await page.setViewport({width:1360,height:880});
  const errors = [];
  const requested = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type()==='error' || m.type()==='warning' && m.text().includes('Content Security Policy')) errors.push(m.text()); });
  page.on('request', r => requested.push(r.url()));
  // Observe the standard Cesium data source add and camera fly methods in QA
  // only; the shipped client exposes no debug override or browser bridge.
  await page.goto(allowed,{waitUntil:'domcontentloaded'});
  const frame = await (await page.waitForSelector('iframe')).contentFrame();
  await frame.waitForSelector('#map-status[data-state=ready]',{timeout:12000}).catch(async e=>{console.error(await frame.evaluate(()=>document.querySelector('#map-status')?.outerHTML),errors,requested);throw e;});
  await frame.waitForSelector('#globe canvas');
  assert.equal(await frame.$eval('#layer-drawer', e => e.open), true);
  const mapCoverage = await frame.evaluate(() => {
    const map = document.querySelector('.map').getBoundingClientRect();
    return Math.round(map.width) === innerWidth && map.height > .8 * innerHeight;
  });
  assert.equal(mapCoverage, true);
  await frame.waitForFunction(() => document.querySelector('#render-credits').innerText.includes('Natural Earth'));
  assert.match(await frame.$eval('#render-credits', e=>e.innerText), /CesiumJS/);
  await frame.evaluate(async () => {
    const value = await import('/vendor/index.js');
    const active = { flights:[], sources:[], removed:[] };
    Object.defineProperty(window,'pilotQA',{value:active});
    const cameraFly = value.Camera.prototype.flyTo;
    value.Camera.prototype.flyTo = function(options){
      if (options.destination) {
        const position = value.Cartographic.fromCartesian(options.destination);
        active.flights.push([value.Math.toDegrees(position.longitude), value.Math.toDegrees(position.latitude), position.height]);
      }
      return Reflect.apply(cameraFly,this,[options]);
    };
    const originalAdd = value.DataSourceCollection.prototype.add;
    value.DataSourceCollection.prototype.add = function(object){
      if (object?.entities) active.sources.push({name:object.name || 'polygon', count:object.entities.values.length});
      return Reflect.apply(originalAdd,this,[object]);
    };
    const originalRemove = value.DataSourceCollection.prototype.remove;
    value.DataSourceCollection.prototype.remove = function(object,...rest){
      active.removed.push(object?.name || 'polygon');
      return Reflect.apply(originalRemove,this,[object,...rest]);
    };
  });
  const baselineExternal = requested.filter(x=> !x.startsWith(allowed) && !x.startsWith(pilotBase) && !x.startsWith('blob:') && !x.startsWith('data:'));
  assert.deepEqual(baselineExternal, []);
  await frame.type('#query','Minneapolis');
  await frame.click('#find');
  const first = await frame.waitForSelector('#search-results button', {timeout:8000}).catch(async e=>{console.error(await frame.evaluate(()=>({value:document.querySelector("#query").value,status:document.querySelector("#search-status").textContent})),errors,requested.slice(-12));throw e;});
  assert.match(await first.evaluate(x=>x.textContent),/Minneapolis, Minnesota/i);
  await first.click();
  await frame.waitForFunction(()=>pilotQA.flights.length>=1);
  const f = await frame.evaluate(()=>pilotQA.flights.at(-1));
  assert.ok(Math.abs(f[0]+93.26)<.15 && Math.abs(f[1]-44.98)<.15 && f[2]>1e6);
  const regionalReceipt = await frame.waitForFunction(() =>
    document.querySelector('#nearby-status').dataset.state === 'ready' &&
    document.querySelector('#region-coordinates').textContent.includes('44.9820') &&
    document.querySelector('#map-position').textContent.includes('44.98°N'));
  assert.ok(regionalReceipt);
  assert.ok(await frame.$$eval('#nearby-places button', e=>e.length >= 2));
  assert.match(await frame.$eval('#region-caption', e=>e.textContent), /No street imagery/);
  assert.ok(requested.some(x=>x.endsWith('/worldview-regions.json')));
  await new Promise(resolve=>setTimeout(resolve,700));
  if (out) await page.screenshot({path:out+'/minneapolis-desktop.png',clip:{x:0,y:0,width:1360,height:790}});
  await frame.$eval('#query', el=>{el.value='44.944,-93.085';});
  await frame.click('#find');
  await frame.waitForFunction(()=>pilotQA.flights.length>=2);
  const cf = await frame.evaluate(()=>pilotQA.flights.at(-1));
  assert.ok(Math.abs(cf[0]+93.085)<.000001 && Math.abs(cf[1]-44.944)<.000001 && cf[2]>1e6);
  assert.match(await frame.$eval('#selected-region', e=>e.textContent), /Selected coordinates/);
  await frame.waitForFunction(() => document.querySelector('#nearby-status').dataset.state === 'ready');
  await frame.click('#nearby-places button');
  await frame.waitForFunction(()=>pilotQA.flights.length>=3);
  assert.notEqual(await frame.$eval('#selected-region', e=>e.textContent), 'Selected coordinates');
  await frame.$eval('#query', el=>{el.value='94,-200';});
  await frame.click('#find');
  await frame.waitForSelector('#search-status[data-state=error]');
  await frame.$eval('#query', el=>{el.value='zzzzzzzzzzzzzz';});
  await frame.click('#find');
  await frame.waitForSelector('#search-status[data-state=empty]');
  await frame.$eval('#query', el=>{el.value='Springfield';});
  await frame.click('#find');
  await frame.waitForFunction(()=>document.querySelectorAll('#search-results button').length>1);
  assert.equal(await frame.evaluate(()=>pilotQA.flights.length),3);

  await frame.click('#layer-earthquakes input');
  await frame.waitForSelector('#layer-earthquakes .layer-status[data-state=ready]',{timeout:20000}).catch(async e=>{
    console.error('Quake diagnostic', await frame.evaluate(()=>({drawer:document.querySelector('#layer-drawer').open, on:document.querySelector('#toggle-earthquakes').checked, message:document.querySelector('#layer-earthquakes .layer-status').outerHTML})), errors, requested.slice(-14));
    throw e;
  });
  await frame.waitForFunction(()=>pilotQA.sources.some(x=>x.name==='earthquakes-points' && x.count>0));
  const quakeStatus = await frame.$eval('#layer-earthquakes .layer-status', x=>x.textContent);
  await frame.click('#layer-earthquakes .show-events');
  await frame.click('#layer-earthquakes details summary');
  await frame.click('#layer-earthquakes details button');
  await frame.waitForFunction(()=>pilotQA.flights.length>=4);
  await frame.click('#layer-alerts input');
  await frame.waitForSelector('#layer-alerts .layer-status[data-state=ready]',{timeout:35000});
  const alertStatus = await frame.$eval('#layer-alerts .layer-status', x=>x.textContent);
  assert.match(alertStatus,/NOAA/);
  const alertCount = await frame.$$eval('#layer-alerts details summary', e=>e.length);
  assert.ok(alertCount>0);
  const renderedAlerts = (await frame.evaluate(()=>pilotQA.sources)).find(x=>x.name==='alerts-points' && x.count>0);
  const approximateCount = Number(alertStatus.match(/(\d+) with approximate zone centers/)?.[1]);
  const alertsCount = Number(alertStatus.match(/(\d+) alerts/)?.[1]);
  assert.ok(renderedAlerts && renderedAlerts.count < approximateCount && approximateCount <= alertsCount);
  assert.equal(await frame.$eval('#active-layers', e=>e.textContent), '2 active');
  assert.match(await frame.$eval('#map-key', e=>e.textContent), /Approximate zone center/);
  await frame.click('#layer-earthquakes .show-events');
  await frame.click('#layer-alerts .show-events');
  await frame.click('#layer-alerts details summary');
  assert.match(await frame.$eval('#layer-alerts details[open] > p', x=>x.textContent),/alert boundary|Reported alert area|no map geometry/);

  await frame.click('#show-notices');
  await frame.waitForSelector('#notices[open]');
  assert.match(await frame.$eval('#notices',x=>x.innerText),/Bilawal Sidhu/);
  await frame.click('#close-notices');
  assert.ok(requested.some(x=>x.includes('/Assets/Textures/NaturalEarthII/') && x.endsWith('.jpg')));
  assert.deepEqual(requested.filter(x=>!x.startsWith(allowed)&&!x.startsWith(pilotBase)&&!x.startsWith('data:')&&!x.startsWith('blob:')),[]);
  assert.ok(!requested.some(x=>/Minneapolis|Springfield|94%2C|44\.944/.test(x)));
  assert.equal(await frame.evaluate(()=>navigator.permissions.query({name:'geolocation'}).then(x=>x.state)),'denied');
  assert.equal(await frame.evaluate(()=>navigator.permissions.query({name:'camera'}).then(x=>x.state)),'denied');
  assert.equal(await frame.evaluate(()=>navigator.permissions.query({name:'microphone'}).then(x=>x.state)),'denied');
  assert.deepEqual(errors, []);
  await frame.$eval('#query', x => { x.value = ''; x.dispatchEvent(new Event('input')); });
  await frame.click('#layer-alerts .show-events');
  await frame.$eval('.layers', x => { x.scrollTop = 0; });
  await frame.click('#reset');
  await frame.waitForFunction(()=>pilotQA.flights.at(-1)[2] > 1e7);
  await new Promise(resolve=>setTimeout(resolve,1300));
  if (out) await page.screenshot({path:out+'/worldview-desktop.png',clip:{x:0,y:0,width:1360,height:790}});
  await frame.click('#layer-earthquakes input');
  await frame.waitForFunction(()=>pilotQA.removed.includes('earthquakes-points'));
  await frame.click('#layer-alerts input');
  await frame.waitForFunction(()=>pilotQA.removed.includes('alerts-points'));
  for (const target of [deniedBase,standaloneDeniedBase]) {
    const denyPage = await browser.newPage();
    await denyPage.goto(target,{waitUntil:'load'});
    assert.equal(denyPage.frames().some(f=>f.url()===pilotBase+'/portal'||f.url()===pilotBase+'/'),false);
    await denyPage.close();
  }
  const phone = await browser.newPage();
  await phone.setViewport({width:390,height:844,isMobile:true,deviceScaleFactor:1,hasTouch:true});
  await phone.goto(liveEdge || allowed,{waitUntil:'networkidle2',timeout:45000});
  const phoneFrame = liveEdge ? phone.mainFrame() : await (await phone.waitForSelector('iframe')).contentFrame();
  await phoneFrame.waitForSelector('#map-status[data-state=ready]',{timeout:45000});
  assert.equal(await phoneFrame.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  assert.equal(await phoneFrame.$eval('#layer-drawer', e=>e.open), false);
  await phoneFrame.tap('#layer-drawer summary');
  assert.equal(await phoneFrame.$eval('#layer-drawer', e=>e.open), true);
  await phoneFrame.tap('#layer-alerts input');
  await phoneFrame.waitForSelector('#layer-alerts .layer-status[data-state=ready]',{timeout:35000});
  await phoneFrame.tap('#layer-drawer summary');
  await new Promise(resolve=>setTimeout(resolve,950));
  if (out) await phone.screenshot({path:out+'/worldview-mobile.png',clip:{x:0,y:0,width:390,height:759}});
  await phoneFrame.type('#query','Minneapolis');
  await phoneFrame.tap('#find');
  await phoneFrame.waitForSelector('#search-results button');
  await phoneFrame.tap('#search-results button');
  await phoneFrame.waitForFunction(() => document.querySelector('#map-position').textContent.includes('44.98°N'));
  assert.equal(await phoneFrame.$eval('#regional-details', e=>e.open), false);
  assert.ok(await phoneFrame.$eval('#render-credits', e=>e.innerText.includes('Natural Earth')));
  await new Promise(resolve=>setTimeout(resolve,600));
  if (out) await phone.screenshot({path:out+'/minneapolis-mobile.png',clip:{x:0,y:0,width:390,height:759}});
  await phoneFrame.tap('#regional-details summary');
  await phoneFrame.waitForFunction(() => document.querySelectorAll('#nearby-places button').length > 1);
  await phoneFrame.tap('#nearby-places button');
  assert.notEqual(await phoneFrame.$eval('#selected-region', e=>e.textContent), 'Minneapolis, Minnesota, United States');
  await phoneFrame.tap('#clear-search');
  await phoneFrame.type('#query','São Paulo');
  await phoneFrame.click('#find');
  assert.match(await (await phoneFrame.waitForSelector('#search-results button')).evaluate(x=>x.textContent),/São Paulo/);
  await phoneFrame.click('#search-results button');
  await phoneFrame.waitForSelector('#search-status[data-state=ready]');
  await phoneFrame.waitForFunction(() => /23\.5[56]°S.*46\.6[23]°W/.test(document.querySelector('#map-position').textContent), {timeout:4500});
  assert.equal(await phoneFrame.$eval('#layer-drawer', e=>e.open), false);
  assert.equal(await phoneFrame.$eval('#search-results', e=>e.children.length), 0);
  await phoneFrame.tap('#clear-search');
  assert.equal(await phoneFrame.$eval('#query', e=>e.value), '');
  assert.ok(await phoneFrame.$eval('#regional-details', e=>e.hidden));
  const narrow = await browser.newPage();
  await narrow.setViewport({width:268,height:790,isMobile:true,deviceScaleFactor:1,hasTouch:true});
  await narrow.goto(allowed,{waitUntil:'domcontentloaded'});
  const narrowFrame = await (await narrow.waitForSelector('iframe')).contentFrame();
  await narrowFrame.waitForSelector('#map-status[data-state=ready]');
  await narrowFrame.type('#query','Minneapolis');
  await narrowFrame.tap('#find');
  await narrowFrame.waitForSelector('#search-results button');
  await narrowFrame.tap('#search-results button');
  await narrowFrame.waitForFunction(() => document.querySelector('#map-position').textContent.includes('44.98°N'));
  assert.equal(await narrowFrame.evaluate(() => {
    const zoom = document.querySelector('#zoom-in').getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth &&
      document.elementFromPoint(zoom.x + zoom.width / 2, zoom.y + zoom.height / 2)?.closest('#zoom-in') !== null;
  }), true);
  if (out) await narrow.screenshot({path:out+'/minneapolis-narrow.png',clip:{x:0,y:0,width:268,height:710}});
  report.browser = { quakeStatus, alertStatus, renderedTitle:await phone.title(), phoneWidth:390,
    noExternalRequests:true, deniedFraming:2, approximateCount, renderedApproximatePoints:renderedAlerts.count, searchCoordinates:cf, searchCity:f };
  console.log(JSON.stringify(report,null,2));
} finally {
  await browser.close();
  for (const s of [approved,denied,standaloneDenied,ownServer]) s.close();
}
