# Desktop test kit (read-only, Sunway)

Runs the Nodeus dashboard, LibreNMS, NetBox and VictoriaLogs on an Ubuntu desktop against the real management network,
**read-only**: SNMP polling only, no device changes, no SSH. Oxidized and Netdisco stay off.

| Tool | URL (localhost only) | Login |
| --- | --- | --- |
| Dashboard | http://localhost:8090 | none to view; `IDEABASE_PASSWORD` in `.env` for engineer actions |
| LibreNMS | http://localhost:8000 | `admin` / `LIBRENMS_ADMIN_PASSWORD` in `.env` |
| NetBox | http://localhost:8001 | `admin` / `NETBOX_SUPERUSER_PASSWORD` in `.env` |
| VictoriaLogs | http://localhost:9428/select/vmui | none (idle until syslog is set up) |

## Before you start
- Written approval covers SNMP polling of the listed management subnets.
- A read-only SNMP credential (v2c community or v3 user). Never a read-write community.
- The switches' SNMP ACL allows this desktop's IP (or SNMP will time out).
- The desktop has a fixed IP.

## Steps
1. `sudo sh desktop/install.sh`: Docker Engine, 4GB swap, checks disk encryption. Log out and in.
2. `sh desktop/gen-env.sh`: creates `.env` with random secrets. Edit it: set `SNMP_RO`,
   or `SNMP_V3_USER`, `SNMP_V3_AUTH`, `SNMP_V3_PRIV`.
3. `cp desktop/devices.txt.example desktop/devices.txt` and list 10-20 management IPs.
4. Optional, 3D campus map: copy `campus-3d.tar.gz` over by USB (floor plans never go in Git), then
   `mkdir -p ~/nodeus-3d && tar -xzf campus-3d.tar.gz -C ~/nodeus-3d`, and set `NODEUS_CAMPUS_DIR` in `.env`
   to the full path, e.g. `/home/you/nodeus-3d`.
5. `sh desktop/start.sh`.
6. First start only: open http://localhost:8000. If LibreNMS shows its install page, click **Finish Install**
   (untick usage reports), then run `sh desktop/start.sh` again.
7. Add the hourly sync line that `start.sh` prints to `crontab -e`.

To add devices later: add them to `devices.txt` and run `sh engines/librenms/add-devices.sh desktop/devices.txt`.

## Safety
- Only listed devices are polled: LibreNMS auto-discovery (LLDP/CDP, OSPF, BGP) is switched off.
- Nothing listens on the network: every port is bound to 127.0.0.1. Keep ufw on deny-incoming.
- Docker bypasses ufw for published ports. If you ever publish one beyond localhost
  (e.g. syslog with `SYSLOG_BIND`), filter senders in the `DOCKER-USER` iptables chain.
- `.env` and `devices.txt` are not in Git. Never commit or paste them.
- If any switch IP is in 172.16.0.0/12, check it does not overlap Docker's networks
  (172.17.0.0/16 default bridge, 172.20.20.0/24 tools network).

## Measure, then tune
After a day: `docker stats --no-stream` and `free -h`. Limits live in `.env` (see `.env.example`).
