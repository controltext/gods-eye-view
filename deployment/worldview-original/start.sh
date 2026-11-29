#!/usr/bin/env bash
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd "$here"
export WORLDVIEW_LOCAL_PORT=${WORLDVIEW_LOCAL_PORT:-8181}
edge=${PORT:-8080}
for p in "$WORLDVIEW_LOCAL_PORT" "$edge"; do
  [[ $p =~ ^[1-9][0-9]{3,4}$ ]] && ((p >= 1024 && p <= 65535)) || { echo 'Invalid port' >&2; exit 1; }
done
[[ $WORLDVIEW_LOCAL_PORT != "$edge" ]] || exit 1
tmp=$(mktemp -d /tmp/worldview-edge.XXXXXXXX)
node_pid=
edge_pid=
cleanup() {
  [[ -z $node_pid ]] || kill "$node_pid" 2>/dev/null || true
  [[ -z $edge_pid ]] || kill "$edge_pid" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 143' TERM INT
sed -e "s|WORLDVIEW_TMP|$tmp|g" -e "s|WORLDVIEW_EDGE_PORT|$edge|g" nginx.conf.template > "$tmp/nginx.conf"
sed -e "s|WORLDVIEW_PRIVATE_PORT|$WORLDVIEW_LOCAL_PORT|g" proxy.conf.template > "$tmp/proxy.conf"
bin=${NGINX_BIN:-nginx}
"$bin" -t -p "$tmp/" -c "$tmp/nginx.conf"
node ../../server/standalone/worldview/serve.mjs &
node_pid=$!
if ! node --input-type=module -e '
  const url = "http://127.0.0.1:" + process.env.WORLDVIEW_LOCAL_PORT + "/healthz";
  for (let i = 0; i < 40; i++) {
    const ready = await fetch(url, { signal: AbortSignal.timeout(250) }).then(x => x.ok, () => false);
    if (ready) process.exit(0);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  process.exit(1);
'; then
  echo 'Worldview private listener did not become ready' >&2
  exit 1
fi
"$bin" -p "$tmp/" -c "$tmp/nginx.conf" -g 'daemon off;' &
edge_pid=$!
wait -n "$node_pid" "$edge_pid"
