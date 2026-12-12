# Lab-only "switch": Linux bridge + net-snmp + lldpd (LLDP-MIB via AgentX)
FROM debian:bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      snmpd snmp lldpd iproute2 iputils-ping python3 openssh-server \
    && rm -rf /var/lib/apt/lists/* && mkdir -p /run/sshd
COPY entrypoint.sh /entrypoint.sh
COPY bridge_mib.py /usr/local/bin/bridge_mib.py
RUN chmod +x /entrypoint.sh /usr/local/bin/bridge_mib.py && python3 /usr/local/bin/bridge_mib.py --selftest
ENTRYPOINT ["/entrypoint.sh"]
