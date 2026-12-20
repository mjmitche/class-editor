#!/bin/bash
# Puts a separate test copy of the site at a temporary public address.
# Runs on this Mac until you press Control-C. For made-up accounts only.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tunnel="$(command -v cloudflared || true)"
[ -n "$tunnel" ] || { echo "cloudflared is not installed."; exit 1; }
port="${PORT:-8091}"
data="$root/data/online-test"   # separate from your own accounts and projects
mkdir -p "$data"
chmod 700 "$data"
log="$(mktemp)"
site=""; tun=""
trap 'kill $site $tun 2>/dev/null || true; rm -f "$log"' EXIT
trap 'exit 0' INT TERM

if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port is in use. Try: PORT=8092 deploy/try-online.sh"; exit 1
fi
"$tunnel" tunnel --config /dev/null --no-autoupdate --url "http://127.0.0.1:$port" >"$log" 2>&1 &
tun=$!
url=""
for _ in $(seq 40); do
    url="$(grep -oE 'https://[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com' "$log" | head -1 || true)"
    [ -z "$url" ] || break
    kill -0 $tun 2>/dev/null || break
    sleep 1
done
[ -n "$url" ] || { echo "Cloudflare did not give an address:"; tail -5 "$log"; exit 1; }
cd "$root"
echo "Test copy of the site (made-up accounts only). Keep this window open and the Mac awake."
PORT="$port" HOST=127.0.0.1 DATA_DIR="$data" SITE_URL="$url" BEHIND_HTTPS=1 node server/main.mjs &
site=$!
# Stop everything if either part stops. Also keeps the Mac from idling to sleep.
caffeinate -i -w $site &
while kill -0 $site 2>/dev/null && kill -0 $tun 2>/dev/null; do sleep 2; done
echo "The test site stopped."
