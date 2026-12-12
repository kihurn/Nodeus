#!/bin/sh
# Usage: pc.sh <mac> <ip/prefix> <gateway>
set -e
ip link set eth1 address "$1"
ip link set eth1 up
ip addr add "$2" dev eth1
ip route replace default via "$3" dev eth1
