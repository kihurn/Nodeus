#!/bin/sh
# Usage: aps.sh <mac> ...
# Simulated access points: one dummy port per AP (ap1, ap2, ...) in VLAN 10, with the AP's MAC
# as a static FDB entry, so the AP shows up in the switch's MAC table (and in trace).
set -e
n=0
for mac in "$@"; do
  n=$((n+1)); p=ap$n
  ip link add "$p" type dummy 2>/dev/null || true
  ip link set "$p" master br0 up
  bridge vlan del dev "$p" vid 1 2>/dev/null || true
  bridge vlan add dev "$p" vid 10 pvid untagged
  bridge fdb replace "$mac" dev "$p" master static vlan 10
done
/entrypoint.sh restart
