#!/bin/sh
# Lab health check: data plane, MAC tables, LLDP, SNMP. Exit non-zero on failure.
cd "$(dirname "$0")"
set -a; . ../.env; set +a
fail=0
# retry up to ~60s: LLDP and MAC learning settle a few seconds after deploy
check() {
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do eval "$2" >/dev/null 2>&1 && { echo "ok   $1"; return; }; sleep 5; done
  echo "FAIL $1"; fail=1
}
x() { docker exec "clab-ideabase-$1" sh -c "$2"; }

check "pc1 -> pc3 (VLAN 10 across core)" "x pc1 'ping -c2 -W1 10.10.10.13'"
check "pc1 -> gateway 10.10.10.1"        "x pc1 'ping -c2 -W1 10.10.10.1'"
check "pc2 -> pc1 (routed via core)"     "x pc2 'ping -c2 -W1 10.10.10.11'"
check "pc4 -> pc1 (via Nokia SR Linux)"  "x pc4 'ping -c2 -W1 10.10.10.11'"
check "acc1 learned pc1 MAC on eth2"     "x acc1 'bridge fdb show br br0' | grep -q '02:00:00:00:00:01 dev eth2 vlan 10'"
check "core1 ARP has pc1"                "x core1 'ip neigh' | grep -q '10.10.10.11 .*02:00:00:00:00:01'"
check "acc1 LLDP sees core1"             "x acc1 'lldpcli show neighbors' | grep -q core1"
check "acc2 LLDP sees core1"             "x acc2 'lldpcli show neighbors' | grep -q core1"
check "SNMP dot1qTpFdb on acc1"          "x core1 \"snmpwalk -v2c -c $LAB_SNMP_RO 172.20.20.12 1.3.6.1.2.1.17.7.1.2.2.1.2\" | grep -q INTEGER"
check "SNMP LLDP remote mgmt on acc1"    "x core1 \"snmpwalk -v2c -c $LAB_SNMP_RO 172.20.20.12 1.0.8802.1.1.2.1.4.2\" | grep -q 172.20.20.11"
exit $fail
