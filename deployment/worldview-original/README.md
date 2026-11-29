# CONTROL TEXT Worldview: original application review

This candidate is based on the original app at `042d19c59c0a0dbdeb0b331b9e81f450ee0c57db`. It compiles the original standalone browser entry point, Vue views, map controls, search, Cesium renderer, and approved layer behavior. It does not substitute the previous pilot renderer. Review approval is not permission to publish the live Framer site.

## Stage without a new project

Reuse only the existing `worldview-preview / staging / worldview-pilot` service. The production project `graceful-growth` must not be edited. Build on a nonproduction Git ref; pin the exact verified tree. Only nginx listens publicly on port 8080. The original build and keyless feed handler run on loopback behind it. The existing staging service URL and existing Framer iframe entry `/portal` can be reused; `/portal` redirects to the single exact allowed document `/?embed=1&portal=1`. The `/` full-map link opens the same restricted profile in its own tab. Default is deny for every other framed path. The allowed parent must be an exact existing Framer review origin; do not add the live domain before release approval.

Build the runtime with `node deployment/worldview-original/build.mjs`, which enables the staging artifact guard, locates the original compiled assets, self-hosts the approved icon font and removes visitor-facing Google font fetches. Run `node scripts/check-worldview-public-build.mjs` and `node --test server/standalone/worldview/policy.test.mjs`. Origin routing is independent of the original, private/local provider middleware. Browser policy is same-origin by default; no policy exception may be added to conceal a failing or unapproved provider.

## Initial data decisions

- Bundled public-domain Natural Earth maps and geographic names: regional/world reference, no street or private visitor location claims. Wire an explicitly reviewed imagery source only after proving displayed resolution and attribution.
- Same-origin `GET /api/public/v1/earthquakes`: keyless USGS past 24 hours of global M2.5+ summaries, fixed upstream, bounded and normalized, per-client/aggregate gateway limits, shared in-memory refresh, stale/missing distinction. Origin search, coordinates and local suggestions bypass HTTP geocoders. Source: [USGS GeoJSON docs](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php).
- No legacy arbitrary API proxy passthrough, credential management, setup token compartment, AI/camera/microphone/geolocation, private/local hardware, military feeds or unofficial live tracking. Other optional layers stay restricted pending exact provider rights, normalized input controls and end-to-end testing; do not treat visibility in the original control catalog as provider availability.
- Public bundle excludes noncommercial TeleGeography cables and Bhote Koshi event imagery and derived geometry. Source and third-party notices are retained. Do not activate unapproved anonymous Esri tiles.

The API gateway strips visitor credentials/cookies and unnecessary forwarding headers before requests reach loopback; no CORS response is granted. The portal retains original interface and role restrictions but no parent command bridge is installed. HTTPS is terminated by Railway's existing edge. Staging UI atlas and proxy must be verified in a real iframe before claiming readiness.

## Existing infrastructure and rollback

The last reviewed pilot deployment is `b279da14-e424-474f-a7a5-dff2cf679a30`, pinned to `4ab7f50bcb35844e9162de48d4a1aadc753476ba`. Record source/config before any staging swap. Restore that exact deployment/source and prior Docker/start settings if the original fails. Verify Framer sandbox and health after rollback. Original production nginx and private backend use the existing dynamic Railway DNS policy; preserve their two-service isolation and no public backend domain. The staging build can operate with loopback without changing or exposing that private production network.

Do not copy existing provider secrets into staging. Initial provider fees are zero for the approved path; Railway compute and egress remain metered. Recent pilot resource averages are not an original-app forecast; measure candidate idle and representative load/current plan before quoting expected monthly cost. Contact the owner before incurring additional charges.

Before public release: verify current original-source advisories and credentials without printing values, run load/recovery/denial/unauthorized framing checks, verify original embedded controls and data on desktop and mobile, review license gates, present exact staging link and remaining limits, then obtain explicit approval before changing the public origin allowlist or publishing Framer. Remove temporary frame origins after the review once authorizations are known.
