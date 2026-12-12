#!/bin/sh
# Render snmpd.conf from env, start lldpd + snmpd, then idle.
: "${SNMP_RO:?SNMP_RO not set}"
: "${SYS_DESCR:=IdeabaseLab-Switch 1.0.0}"
mkdir -p /var/agentx
cat > /etc/snmp/snmpd.conf <<CONF
agentAddress udp:161
rocommunity ${SNMP_RO} default
sysName $(hostname)
sysDescr ${SYS_DESCR}
sysLocation lab
sysServices 6
pass_persist .1.3.6.1.2.1.17 /usr/local/bin/bridge_mib.py
master agentx
agentXSocket /var/agentx/master
CONF
snmpd -Lo -C -c /etc/snmp/snmpd.conf
sleep 1
lldpd -x -X /var/agentx/master
exec sleep infinity
