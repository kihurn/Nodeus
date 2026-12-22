#!/bin/sh
# Add switches to LibreNMS: from a file (one IPv4 per line, # comments) or, with no file, the lab switches.
# SNMP credentials come from the container env (../../.env), never from the command line:
#   SNMPv3: SNMP_V3_USER, SNMP_V3_AUTH, SNMP_V3_PRIV (+ optional SNMP_V3_AUTH_PROTO, SNMP_V3_PRIV_PROTO)
#   SNMPv2c: SNMP_RO, else LAB_SNMP_RO
# Auto-discovery is turned off first, so LibreNMS polls only the devices listed here.
L="docker exec -u librenms librenms lnms"
for k in xdp ospf bgp; do $L config:set autodiscovery.$k false >/dev/null; done
# The defaults (24 and 16 at once) need far more than this container's 512 MB: the kernel kills them and they start over
$L config:set service_poller_workers 4 >/dev/null
$L config:set service_discovery_workers 2 >/dev/null
$L config:set geoloc.latlng false >/dev/null   # never send location text to an outside geocoder

if [ -n "$1" ]; then ips=$(tr -d '\r' < "$1" | sed 's/#.*//'); else ips="172.20.20.11 172.20.20.12 172.20.20.13 172.20.20.14"; fi
for ip in $ips; do
  echo "$ip" | grep -qE '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || { echo "skip (not an IPv4 address): $ip"; continue; }
  docker exec -u librenms -e IP="$ip" librenms sh -c '
    if [ -n "$SNMP_V3_USER" ]; then
      lnms device:add --v3 -u "$SNMP_V3_USER" -A "$SNMP_V3_AUTH" -a "${SNMP_V3_AUTH_PROTO:-SHA}" \
        -X "$SNMP_V3_PRIV" -x "${SNMP_V3_PRIV_PROTO:-AES}" "$IP"
    else
      lnms device:add --v2c -c "${SNMP_RO:-$LAB_SNMP_RO}" "$IP"
    fi'
done
$L device:discover all; $L device:poll all; $L device:discover all
