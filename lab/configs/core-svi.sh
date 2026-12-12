#!/bin/sh
# Core is the L3 gateway for VLAN 10 and 20, so its ARP table maps PC IP to MAC.
set -e
echo 1 > /proc/sys/net/ipv4/ip_forward
for v in 10 20; do
  bridge vlan add dev br0 vid "$v" self
  ip link add link br0 name "vlan$v" type vlan id "$v"
  ip addr add "10.$v.$v.1/24" dev "vlan$v"
  ip link set "vlan$v" up
done
