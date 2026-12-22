#!/bin/sh
# Render snmpd.conf from env, start snmpd + lldpd, then idle.
# `entrypoint.sh restart` restarts both daemons (used once ports are renamed and configured).
if [ "$1" = restart ]; then
  kill $(pidof lldpd snmpd) 2>/dev/null; sleep 1
fi
: "${SNMP_RO:?SNMP_RO not set}"
: "${SYS_DESCR:=IdeabaseLab-Switch 1.0.0}"
mkdir -p /var/agentx
[ "$1" = restart ] || cat > /etc/snmp/snmpd.conf <<CONF
agentAddress udp:161
rocommunity ${SNMP_RO} default
sysName ${SYS_NAME:-$(hostname)}
sysDescr ${SYS_DESCR}
sysLocation ${SYS_LOCATION:-lab}
sysServices 6
pass_persist .1.3.6.1.2.1.17 /usr/local/bin/bridge_mib.py
master agentx
agentXSocket /var/agentx/master
CONF
# SSH login for config backups (Oxidized). Lab password from .env via SSH_PASSWORD.
if [ "$1" != restart ] && [ -n "$SSH_PASSWORD" ]; then
  id netops >/dev/null 2>&1 || useradd -m -s /bin/bash -G adm netops   # adm: may read LLDP neighbours
  # nodeus_ro: read-only login for the Nodeus collector
  id nodeus_ro >/dev/null 2>&1 || useradd -m -s /bin/bash -G adm nodeus_ro
  printf 'netops:%s\nnodeus_ro:%s\n' "$SSH_PASSWORD" "$SSH_PASSWORD" | chpasswd
  /usr/sbin/sshd
fi
snmpd -Lo -C -c /etc/snmp/snmpd.conf
sleep 1
lldpd -x -X /var/agentx/master
sleep 1
# LLDP on data ports only; advertise the mgmt IP so tools can follow neighbours
lldpcli configure system interface pattern "eth*,!eth0"
lldpcli configure system ip management pattern eth0
# Port ID = interface name, like real switches (otherwise tools show a MAC)
lldpcli configure lldp portidsubtype ifname
[ "$1" = restart ] || exec sleep infinity
