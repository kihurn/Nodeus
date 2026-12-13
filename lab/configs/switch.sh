#!/bin/sh
# Usage: switch.sh "<trunk ports>" "<access port:vlan> ..."
# Trunks carry VLANs 10 and 20 tagged; access ports are untagged in one VLAN.
set -e
# BR_STP=1 turns on spanning tree before any port joins (labs with redundant links)
ip link add br0 type bridge vlan_filtering 1 ${BR_STP:+stp_state 1} 2>/dev/null || true
ip link set br0 up
for p in $1; do
  ip link set "$p" master br0 && ip link set "$p" up
  bridge vlan add dev "$p" vid 10
  bridge vlan add dev "$p" vid 20
done
for a in $2; do
  p=${a%%:*}; v=${a##*:}
  ip link set "$p" master br0 && ip link set "$p" up
  bridge vlan del dev "$p" vid 1
  bridge vlan add dev "$p" vid "$v" pvid untagged
done
# snmpd caches interface names from before containerlab renamed them to ethN; restart daemons.
/entrypoint.sh restart
