#!/bin/sh
# Bring up the whole lab from scratch (or after a WSL restart). Run inside the ideabase-lab WSL distro.
# Order matters: lab first (creates the `clab` network), then NetBox, then Oxidized.
set -e
cd "$(dirname "$0")"
[ -f .env ] || { echo "missing .env (copy .env.example and fill it)"; exit 1; }

sh lab/up.sh
sh lab/verify.sh

sh engines/netbox/dc.sh up -d
echo "waiting for NetBox..."
until curl -sf -o /dev/null http://127.0.0.1:8001/login/; do sleep 5; done
sh engines/oxidized/dc.sh up -d   # reads its device list from NetBox: empty until Nodeus has approved switches
echo "done: NetBox :8001  Oxidized :8888 (on http://localhost). Next: sh lab/nodeus.sh up -d --build"
