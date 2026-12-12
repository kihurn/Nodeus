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
sleep 1
# LLDP on data ports only; advertise the mgmt IP so tools can follow neighbours
lldpcli configure system interface pattern "eth*,!eth0"
lldpcli configure system ip management pattern eth0
# Port ID = interface name, like real switches (otherwise tools show a MAC)
lldpcli configure lldp portidsubtype ifname
exec sleep infinity
