# Worldview functional pilot (staging only)

A separately built Control Text preview, based on God’s Eye View. It preserves the original application; it does not re-enable the original feature catalog or API. Only this isolated renderer, vetted public data and their retained notices go into the pilot image. The normal production Railway config, application bundle and Framer production site are not changed by this branch.

## Pilot scope

- Search 7,342 Natural Earth city/town points worldwide, or decimal latitude/longitude. The location lookup takes place entirely in the browser. It does not supply street addresses, POIs, persons, IP locations, or every settlement.
- USGS global reported M2.5+ earthquakes in the past seven days, with map markers, event list and selection.
- Active NOAA/NWS alerts for U.S. land and relevant marine areas. Official polygons when supplied; clearly labeled **approximate zone centers** otherwise when found in the local NWS catalog. Zone centers cannot tell you if you are inside a warning area. Some alerts are list-only. Check official weather alerts before making safety decisions.
- Natural Earth world-scale imagery instead of the legacy Esri endpoint. Expect no street-level imagery. Code and sources credited in the UI; separate MIT and third-party notices are served.
- Unapproved original app layers, assets (including TeleGeography cables and Bhote Koshi imagery and derived geometry), general proxies, paid services, MCP, setup, tracking, camera and microphone are not part of this build. It ships no credentials and imports no original app source graph.

## Local checks

Use the Node version in repository CI. After `npm ci`:

```sh
node deployment/worldview-pilot/build.mjs
node --test server/pilot/feeds.test.mjs deployment/worldview-pilot/tests/*.test.mjs
bash deployment/worldview-pilot/tests/edge.sh
CHROME_BIN=/path/to/chromium node deployment/worldview-pilot/tests/browser.mjs
```

Use the optional `NGINX_BIN` to select the local nginx executable. Chromium QA configures a local mock Framer parent with the real iframe sandbox flags and real feeds; it is not a substitute for second-pass tests on Framer itself. The live feeds depend on outbound network access. If desired, run the local nginx/Node pair with `bash deployment/worldview-pilot/start.sh`; defaults are public edge :8080 and private loopback :8181. Never expose :8181. Stop both processes by stopping the launcher.

## Hosting and Framer

1. Use a dedicated, non-production Railway environment or preview-only project. Do not copy production credentials or connect the pilot branch to production. New Railway services no longer accept a custom `railway.json` config path. For the existing preview, use the deployment-only branch `patch/worldview-preview-deploy-only` and never merge it into `main`: its root `Dockerfile` is byte-identical to `deployment/worldview-pilot/Dockerfile` and the legacy `railway.json` is deliberately absent from the root. In the staging service set `RAILWAY_DOCKERFILE_PATH=/deployment/worldview-pilot/Dockerfile`, start command `bash deployment/worldview-pilot/start.sh`, health check `/healthz` (45 seconds), restart on failure with up to three attempts, one replica, idle sleep, 0.5 GB RAM and 0.5 vCPU limits. Publish nginx port 8080 only; no TCP proxy, database or direct backend port. The private Node listener is loopback-only. Pin the tested staging deployment commit, not `main`.
2. Set `WORLDVIEW_FRAMER_PREVIEW_ORIGIN` to the exact current HTTPS branch origin, with no slash, port, query, custom domain or wildcard. Only `/portal` becomes frameable by that origin. Other documents deny framing. Publish no custom domain. Use the staging service’s generated HTTPS domain only after deployment reaches success.
3. In the isolated Framer `worldview` branch, update the iframe `src` to that domain's exact `/portal` route and the optional standalone link to its root. Keep `sandbox="allow-scripts allow-same-origin"`, no popup/form/top navigation grants, denied camera/mic/geolocation and no parent-message bridge. An ordinary official NWS alerts link may live in the Framer page outside the sandbox. Preserve the existing heading, responsive layout and branch-only status. Never merge or publish the production Framer site for this pilot.
4. Browser QA on that exact Framer branch: desktop and phone, no overflow, Minneapolis then coordinate fly-to, USGS markers/list, NWS polygon or labeled approximate symbol plus list, sources/credits, stale/error labels, third-party frames rejected. Validate Railway's trusted X-Real-IP boundary by verifying caller-provided header variation cannot create new quotas through the Railway public route. Pin the tested revision and record observed startup, error rate and billed use. Test that production deployments and /worldview are unchanged.
5. To end review, revert the Framer branch preview link first, then remove the pilot's generated domain and stop/delete only its staging resources per user instruction. To roll back a pilot update, restore the last staging Git ref and check the staging deployment. This does not roll back the original production service. Name, design and next-layer rights need separate approval before promoting anything.

## Gateway and feed contract

The only upstream data operations are exact GET `/api/public/v1/earthquakes` and `/api/public/v1/alerts`, without query strings, cookies, credentials, bodies or arbitrary upstream paths. There is no CORS grant. Browser Fetch Metadata is a defensive filter, not authentication. The feeds are deliberately public data; a caller can make a direct bounded GET. Use actual authentication before implementing any private or billed API.

nginx applies per-client (12/min, burst five) and aggregate (90/min, burst 18) throttles across both feeds. The per-client identity assumes only Railway's trusted public edge populates X-Real-IP; no direct path to a listener may be published. Backend enforces its own aggregate rate independent of headers. No raw search or access logs are required. Each upstream cache coalesces refreshes and imposes one fetch per minute at most, expiry labels, provider timeout, size limits, normalized fields and stale/empty/unavailable distinction. Keep a single worker/replica until a shared refresh cache and budget are available. Hosting is separate from provider charges. No paid API is used.

See [Search provenance](web/worldview-places.NOTICE.md) and [Feed provenance](FEEDS.md) for coverage, licensing and data update instructions.
