#!/bin/sh
# Start the read-only Sunway test stack: LibreNMS, NetBox, VictoriaLogs, add devices, sync, then the dashboard.
# Needs: ../.env (desktop/gen-env.sh) with SNMP values, and desktop/devices.txt (one IPv4 per line).
set -e
cd "$(dirname "$0")/.."
[ -f desktop/devices.txt ] || { echo "create desktop/devices.txt first (see devices.txt.example)"; exit 1; }
grep -qE '^(SNMP_RO|SNMP_V3_USER)=.' .env || { echo "set SNMP_RO or SNMP_V3_* in .env first"; exit 1; }
if sed 's/#.*//' desktop/devices.txt | grep -qE '^ *172\.(1[6-9]|2[0-9]|3[01])\.'; then
  echo "WARN a device is in 172.16.0.0/12: make sure it does not overlap Docker networks (172.17.0.0/16, 172.20.20.0/24)"
fi

# Tools share one Docker network (same name and addresses as the lab, so compose files stay unchanged)
docker network inspect clab >/dev/null 2>&1 || docker network create --subnet 172.20.20.0/24 clab

(cd engines/librenms && docker compose --env-file ../../.env up -d)
(cd engines/victorialogs && docker compose --env-file ../../.env up -d)
sh engines/netbox/dc.sh up -d

echo "waiting for LibreNMS and NetBox..."
until docker exec -u librenms librenms lnms --version >/dev/null 2>&1 \
   && curl -sf -o /dev/null http://127.0.0.1:8001/login/; do sleep 5; done
sleep 20

sh engines/librenms/create-admin.sh >/dev/null 2>&1 || true
sh engines/librenms/create-api-token.sh
sh engines/librenms/add-devices.sh desktop/devices.txt   # devices already added are skipped by LibreNMS
sh sync/run.sh
(cd dashboard && docker compose --env-file ../.env up -d --build)
echo "done: Dashboard http://localhost:8090  LibreNMS http://localhost:8000  NetBox http://localhost:8001  VictoriaLogs http://localhost:9428/select/vmui"
echo "hourly sync: add to 'crontab -e':  0 * * * * sh $(pwd)/sync/run.sh >> $HOME/nodeus-sync.log 2>&1"
