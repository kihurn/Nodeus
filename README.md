# Nodeus lab

Lab for the Ideabase network platform: discovery, inventory and MAC/port tracing tested on a virtual network before any real one. **Lab only. Never point these tools at a real network.**

## What runs

| Part | Where | Address |
| --- | --- | --- |
| Lab switches `core1`, `acc1`, `acc2` (Linux bridge + net-snmp + lldpd) | Containerlab | 172.20.20.11–13 |
| Nokia SR Linux switch `srl1` (real NOS, public image `ghcr.io/nokia/srlinux`) | Containerlab | 172.20.20.14 |
| Test PCs `pc1`–`pc4` | Containerlab | 172.20.20.21–24; data 10.10.10.11, 10.20.20.12, 10.10.10.13, 10.10.10.14 |
| Netdisco (MAC history; lab reference only, port control off) | `engines/netdisco` | http://localhost:5000 |
| LibreNMS (discovery, versions, map) | `engines/librenms` | http://localhost:8000 (user `admin`, password in `.env`) |
| NetBox (inventory, cables, OS version field) | `engines/netbox` | http://localhost:8001 (user `admin`, `NETBOX_SUPERUSER_PASSWORD`) |
| Oxidized (config backups + diffs, secrets masked) | `engines/oxidized` | http://localhost:8888 |
| VictoriaLogs (syslog on UDP/TCP 514, LogsQL search) | `engines/victorialogs` | http://localhost:9428/select/vmui |
| Desktop test kit (read-only, real network) | `desktop/` | see `desktop/README.md` |
| LibreNMS to NetBox sync (add new devices, report drift) | `sync/` | `sh sync/run.sh` |
| Nodeus dashboard (Sunway view; devices untouched) | `dashboard/` | http://localhost:8090, see `dashboard/README.md` |

Topology: `core1` eth1 ↔ `acc1` eth1, `core1` eth2 ↔ `acc2` eth1 (trunks, VLAN 10/20). `pc1` on acc1 eth2 (VLAN 10), `pc2` on acc1 eth3 (VLAN 20), `pc3` on acc2 eth2 (VLAN 10). `core1` eth3 ↔ `srl1` ethernet-1/1 (VLAN 10 tagged), `pc4` on srl1 ethernet-1/2. `core1` routes between VLANs.

## Host setup (once, Windows)

1. `%USERPROFILE%\.wslconfig`:
   ```ini
   [wsl2]
   memory=16GB
   nestedVirtualization=true
   ```
2. Lab distro on D:
   ```powershell
   wsl --install Ubuntu-24.04 --name ideabase-lab --location D:\VMs\WSL\ideabase-lab --no-launch
   ```
3. Inside it: user `lab` with sudo, `/etc/wsl.conf` with `[boot] systemd=true` and `[user] default=lab`, then
   `curl -sL https://containerlab.dev/setup | sudo -E bash -s "all"` (Docker Engine + Containerlab), and add `lab` to groups `docker` and `clab_admins`.
4. `cp .env.example .env` and fill in random values.

## Run

```sh
wsl -d ideabase-lab
cd /mnt/d/Projects/IdeabaseNetwork
sh start.sh          # lab + engines + discovery
sh lab/verify.sh     # data plane, MAC tables, LLDP, SNMP
```

Stop: `sh lab/down.sh`, `sh engines/netdisco/dc.sh down`, `(cd engines/librenms && docker compose --env-file ../../.env down)`.

**Keep WSL running.** WSL stops an idle distro, and the lab loses its links when it comes back. Keep a terminal open on `ideabase-lab` (or run `wsl -d ideabase-lab -- sleep infinity`). After a restart, run `sh start.sh` again.

## Nodeus app

React UI in `src/`, Node server in `server.ts` and `server/`, Docker wrapper in `cli/`. Needs Node 22.9 or newer.

```sh
npm ci
npm run dev        # http://localhost:3000, blank until setup
npm test
```

Set `NODEUS_DATA_MODE=demo` in `.env` to start with sample data. The first page creates the admin account; Discovery then walks through subnets, a read-only login, a scan and approval. **There is no live collector yet**: `server/worker/probe-server.ts` is where ping and SSH go. Until then a scan reports that nothing is attached, and devices show "Not checked".

For Docker: `npm run cli:build && npm link`, then `nodeus start` (see `docs/DEPLOYMENT.md`). The Python dashboard in `dashboard/` is separate and is the one that reads LibreNMS and NetBox.

## Notes

- Stock net-snmp has no BRIDGE-MIB for Linux bridges; `lab/node/bridge_mib.py` serves the MAC table (dot1d/dot1q FDB, base ports, PVID) so Netdisco and LibreNMS can read it.
- Switch version is the `SYS_DESCR` env per node in `lab/topology.clab.yml`. LibreNMS logs version changes in the event log.
- SR Linux exposes version, interfaces and LLDP over SNMP but **not its MAC table** (no BRIDGE-MIB), so Netdisco cannot trace MACs behind `srl1`. Real mixed-vendor networks will have the same gap; trace for those needs a CLI/API collector.
- SR Linux needs real Linux file permissions, so `lab/up.sh` keeps Containerlab node folders in `~/clab` inside WSL, not on D:.
- Per-host settings (memory limits, GUI/syslog bind IPs, retention) are optional `.env` variables with defaults in each compose file; see `.env.example`. Docker bypasses ufw, so syslog is bound to one host IP (`SYSLOG_BIND`); filter senders in the `DOCKER-USER` chain.
- Lab node net-snmp does not report Linux interface aliases as `ifAlias`; real switches do.
- Containerlab cannot emulate switch stacks; stacks will be tested with recorded SNMP data.
- After wiping LibreNMS volumes (`down -v`), open http://localhost:8000 once and click **Finish Install**, then log in as `admin`.
- Data flow: LibreNMS discovers (live state). `sync/` adds devices NetBox has never seen (with interfaces, mgmt IP, LLDP cables) and only *reports* differences for known ones, because NetBox is the intended state: accept a difference by editing NetBox. Oxidized backs up whatever NetBox lists. Switches send syslog to VictoriaLogs (172.20.20.70). Lab switches are backed up over SSH as user `netops` (`LAB_SSH_PASSWORD`).
- NetBox's first start runs migrations for several minutes; if `start.sh` stops there, run it again.
- Next: Cisco IOL-L2 node, Aruba AOS-CX, OpenSearch.
