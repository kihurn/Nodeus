#!/bin/sh
# (Re)create the lab logins on srl1; they are lost when its container restarts.
# netops: may change config (Oxidized, approved changes). nodeus_ro: may only read (collector).
set -e
cd "$(dirname "$0")"
set -a; . ../.env; set +a
docker exec -i clab-ideabase-srl1 sr_cli -ed --post "commit save" <<CLI
set / system snmp access-group SNMPv2-RO-Community community-entry RO-Community community ${LAB_SNMP_RO}
set / system aaa authentication user netops password ${LAB_SSH_PASSWORD} superuser true
set / system aaa authorization role reader services [ cli ]
set / system configuration role reader rule / action read
set / system aaa authentication user nodeus_ro password ${LAB_SSH_PASSWORD} role [ reader ]
CLI
