#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
export PORT=${PORT:-18760}
export WORLDVIEW_LOCAL_PORT=${WORLDVIEW_LOCAL_PORT:-18761}
logs=$(mktemp)
bash deployment/worldview-pilot/start.sh >"$logs" 2>&1 &
edge=$!
cleanup() { kill "$edge" 2>/dev/null || true; wait "$edge" 2>/dev/null || true; rm -f "$logs"; }
trap cleanup EXIT
base="http://127.0.0.1:$PORT"
for _ in {1..40}; do
  if curl -sf "$base/healthz" > /dev/null; then break; fi
  sleep .15
done
curl -fsS "$base/healthz" >/dev/null || { cat "$logs"; exit 1; }
status() { curl --path-as-is --max-time 20 -sS "$@" -o /dev/null -w '%{http_code}'; }
[[ $(status "$base/") = 200 ]]
[[ $(status "$base/api/geocode") = 404 ]]
[[ $(status "$base/mcp") = 404 ]]
[[ $(status "$base/api/public/v1/earthquakes?query=test") = 404 ]]
[[ $(status "$base/api/public/v1/%65arthquakes") = 404 ]]
[[ $(status "$base/api/public/v1//earthquakes") = 404 ]]
[[ $(status "$base/api/public/v1/alerts" -X OPTIONS) = 405 ]]
[[ $(status "$base/api/public/v1/alerts" -H 'Sec-Fetch-Site: cross-site') = 403 ]]
for _ in {1..6}; do
  [[ $(status "$base/api/public/v1/alerts" -H 'Sec-Fetch-Site: cross-site' -H 'X-Real-IP: 198.51.100.123') = 403 ]]
done
[[ $(status "$base/api/public/v1/earthquakes" -H 'Sec-Fetch-Site: cross-site' -H 'X-Real-IP: 198.51.100.123') = 429 ]]
[[ $(status "$base/api/public/v1/earthquakes" -H 'Sec-Fetch-Site: cross-site' -H 'X-Real-IP: 198.51.100.124') = 403 ]]
echo 'nginx routing and shared-per-client layer limits passed'
