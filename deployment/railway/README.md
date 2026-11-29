# Railway production runbook

## Layout and guardrails

- Project: `graceful-growth`; environment: `production`.
- Public ingress is the existing nginx service and HTTPS domain. nginx forwards
  frontend traffic to `gods-eye-view.railway.internal:8080`. Keep the
  `gods-eye-view` service private: no public domain or TCP proxy.
- Keep the existing public API deny policy. The backend does not install the
  credential editor or local MCP server in production. Existing provider
  middleware still enforces its own Host, Origin, proxy and quota checks.
- The backend Docker image runs the Vite build once and serves only `dist/`,
  with no dev server, module transforms, source file routing, or HMR in the
  runtime process. The private listener supports IPv4 and IPv6 on the same port.
- `GEV_ALLOWED_HOSTS` must contain the exact Host names nginx actually sends;
  keep the working value unless the nginx Host policy changes. No wildcard.
  Keep `GEV_KEY_SETUP_TRUSTED_PEERS=none`, and keep `PORT=8080`.
  The production entry point binds dual stack and does not read `HOST`.
- Never put private credentials in Git, build args or browser assets. The current
  deployment does not have provider credentials configured. If an approved
  feature later requires credentials, store server keys in Railway runtime
  variables. Public client tokens are a separate decision: scope them to the
  intended APIs and origin, and account for build-time embedding explicitly.
- No API routes are being made public by this deployment change. Live feeds
  that depend on the gateway's blocked `/api` routes remain limited. Changes
  to that policy should be reviewed and approved separately, route by route.

## Deployment and verification

1. Verify the source commit, both services' effective settings, the absence of
   unrelated staged changes, and both service rollback points. Do not push to
   an auto-deploy branch before approval.
2. The checked-in `railway.json` selects `deployment/railway/Dockerfile`
   and the `/healthz` readiness check for the GitHub-backed service. Use
   the repository root as the build context and the Dockerfile CMD, not
   a Vite start command. The nginx image service does not read this repo
   configuration. Do not change public domains, nginx rules or credentials.
3. Wait for the exact candidate deployment to reach SUCCESS. Confirm the
   production boot log identifies a built-asset server on port 8080. Confirm
   nginx still routes over the private service name. Check the public entry
   point, a hashed JS asset and a Cesium asset; repeat for more than one fresh
   browser load. Verify the loading screen gives way to the globe and that
   basic navigation works. Check for client exceptions and new 5xx responses.
   A blocked API response is expected; do not disable the deny rule to clear it.
4. If the backend health check passes but nginx fails after the service address
   changes, inspect gateway logs and the configured DNS resolver first. Do not
   work around private DNS by adding a public backend URL.
5. Check backend memory and restart logs after the browser tests. If verification
   fails after traffic was switched, restore the recorded prior deployment,
   then revert the release commit so future builds use the previous config. Do not touch nginx unless a separately approved gateway
   change was made and needs to be reverted. Verify restored routing and note
   that the original dev-mode startup problem may still exist after rollback.

## Local regression test

Run `npm ci`, `npm run build`, then
`node deployment/railway/smoke.mjs /path/to/chrome-headless-shell`.
The smoke launches the production process with a 256 MiB V8 heap cap, tests
IPv4 and IPv6, browser security headers, a private keyless endpoint, and the
expected denies. A local test proxy models the gateway's public API block;
the browser must initialize the compiled globe through that proxy. This is
not a substitute for the Railway health check and post-deploy browser test.
