#!/bin/sh
# Re-read the lab after a redeploy: ports first, then poll (fills MACs), then LLDP links.
L="docker exec -u librenms librenms lnms"
H="172.20.20.11 172.20.20.12 172.20.20.13 172.20.20.14"
for h in $H; do $L device:discover $h -m ports >/dev/null; done
for h in $H; do $L device:poll $h >/dev/null; done
for h in $H; do $L device:discover $h -m discovery-protocols >/dev/null; done
