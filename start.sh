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

echo "waiting for engines..."
until docker exec netdisco-netdisco-backend-1 true 2>/dev/null \
   && docker exec -u librenms librenms lnms --version >/dev/null 2>&1; do sleep 5; done
sleep 20

sh engines/librenms/add-devices.sh >/dev/null 2>&1 || true   # fails harmlessly if already added
sh engines/librenms/create-admin.sh >/dev/null 2>&1 || true
sh engines/librenms/refresh.sh
sh engines/netdisco/discover.sh >/dev/null   # last, so every switch's LLDP has settled
echo "done: Netdisco http://localhost:5000  LibreNMS http://localhost:8000"
