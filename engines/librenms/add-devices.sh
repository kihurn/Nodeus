#!/bin/sh
# Add lab switches (172.20.20.0/24 only) to LibreNMS; community comes from the container env (LAB_SNMP_RO).
for ip in 172.20.20.11 172.20.20.12 172.20.20.13 172.20.20.14; do
  docker exec -u librenms librenms sh -c "lnms device:add --v2c -c \"\$LAB_SNMP_RO\" $ip"
done
docker exec -u librenms librenms sh -c 'lnms device:discover all; lnms device:poll all; lnms device:discover all'
