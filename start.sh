#!/bin/sh
# Bring up the whole lab from scratch (or after a WSL restart). Run inside the ideabase-lab WSL distro.
# Order matters: lab first (creates the `clab` network), then engines, then discovery.
set -e
cd "$(dirname "$0")"
[ -f .env ] || { echo "missing .env (copy .env.example and fill it)"; exit 1; }

sh lab/up.sh
sh lab/verify.sh

sh engines/netdisco/dc.sh up -d
(cd engines/librenms && docker compose --env-file ../../.env up -d)
(cd engines/victorialogs && docker compose --env-file ../../.env up -d)
sh engines/netbox/dc.sh up -d

echo "waiting for engines..."
until docker exec netdisco-netdisco-backend-1 true 2>/dev/null \
   && docker exec -u librenms librenms lnms --version >/dev/null 2>&1 \
   && curl -sf -o /dev/null http://127.0.0.1:8001/login/; do sleep 5; done
sleep 20

sh engines/librenms/add-devices.sh >/dev/null 2>&1 || true   # fails harmlessly if already added
sh engines/librenms/create-admin.sh >/dev/null 2>&1 || true
sh engines/librenms/create-api-token.sh
sh engines/librenms/refresh.sh
sh engines/netdisco/discover.sh >/dev/null   # after refresh, so every switch's LLDP has settled
sh sync/run.sh                               # LibreNMS -> NetBox
sh engines/oxidized/dc.sh up -d              # reads its device list from NetBox
(cd dashboard && docker compose --env-file ../.env up -d --build)
echo "done: Dashboard :8090  Netdisco :5000  LibreNMS :8000  NetBox :8001  Oxidized :8888  VictoriaLogs :9428 (all on http://localhost)"
