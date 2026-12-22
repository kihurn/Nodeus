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

Set `NODEUS_DATA_MODE=demo` in `.env` to start with sample data. Live data needs the collector container, so use Docker or the lab for that.

What it does live:

- **Watch:** ping every 30 s, SSH facts every 5 min (version, ports, neighbors) with a read-only login. Three missed pings = down; devices behind it show as unreachable, not as extra alarms.
- **Add a switch:** set up a new Huawei switch over the console cable from Chrome or Edge (Web Serial), then deploy it. Fixed templates in `src/shared/staging.ts`, no AI.
- **Changes:** the AI or an engineer drafts commands for Huawei VRP or Nokia SR Linux. `src/shared/change-guard.ts` decides what is allowed, the engineer approves with their own switch login, and Nodeus checks the result and undoes it if something broke.
- **Records:** NetBox holds the inventory, Oxidized the config history. Set `NETBOX_URL`, `NETBOX_TOKEN`, `NETBOX_SITE` and `OXIDIZED_URL`.

Tested only on the lab: Nokia SR Linux is the real vendor OS; the Huawei side is `lab/sim/vrp.mjs`, an imitation. **Try the Huawei parts on a spare switch before using them on a real one.** Other brands are watched by ping only.

### Nodeus in the lab

Inside the `ideabase-lab` distro, after `sh start.sh`:

```sh
sh lab/nodeus.sh up -d --build     # http://localhost:3000
```

Make your own administrator, or set a new password for one (it asks for the password in the terminal):

```sh
sh lab/nodeus.sh exec nodeus-gateway node dist-server/server/ops/create-admin.js
```

Subnet to scan `172.20.20.0/27`, first switch `172.20.20.11`, login `nodeus_ro` with `LAB_SSH_PASSWORD`; `netops` with the same password may change things. For the AI, set `AI_MODE=local`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` and `AI_REASONING_EFFORT=none` in `.env`.

Console setup without a switch: run `await import("/lab-sim/browser.mjs")` in the browser console on the Nodeus page, then press Connect. `lab/sim/run.sh` puts the result on the lab network. A port description of `simulate-fault` cuts that switch's uplink, to see the automatic undo.

For Docker: `npm run cli:build && npm link`, then `nodeus start` (see `docs/DEPLOYMENT.md`). The Python dashboard in `dashboard/` is separate and reads LibreNMS and NetBox.

## Notes

- Stock net-snmp has no BRIDGE-MIB for Linux bridges; `lab/node/bridge_mib.py` serves the MAC table (dot1d/dot1q FDB, base ports, PVID) so Netdisco and LibreNMS can read it.
- Switch version is the `SYS_DESCR` env per node in `lab/topology.clab.yml`. LibreNMS logs version changes in the event log.
- SR Linux exposes version, interfaces and LLDP over SNMP but **not its MAC table** (no BRIDGE-MIB), so Netdisco cannot trace MACs behind `srl1`. Real mixed-vendor networks will have the same gap; trace for those needs a CLI/API collector.
- SR Linux needs real Linux file permissions, so `lab/up.sh` keeps Containerlab node folders in `~/clab` inside WSL, not on D:.
- Per-host settings (memory limits, GUI/syslog bind IPs, retention) are optional `.env` variables with defaults in each compose file; see `.env.example`. Docker bypasses ufw, so syslog is bound to one host IP (`SYSLOG_BIND`); filter senders in the `DOCKER-USER` chain.
- Lab node net-snmp does not report Linux interface aliases as `ifAlias`; real switches do.
- Containerlab cannot emulate switch stacks; stacks will be tested with recorded SNMP data.
- After wiping LibreNMS volumes (`down -v`), open http://localhost:8000 once and click **Finish Install**, then log in as `admin`.
- Data flow: LibreNMS discovers (live state). `sync/` adds devices NetBox has never seen (with interfaces, mgmt IP, LLDP cables) and only *reports* differences for known ones, because NetBox is the intended state: accept a difference by editing NetBox. Oxidized backs up whatever NetBox lists. Switches send syslog to VictoriaLogs (172.20.20.70). Lab switches are backed up over SSH as the read-only user `nodeus_ro` (`LAB_SSH_PASSWORD`).
- NetBox's first start runs migrations for several minutes; if `start.sh` stops there, run it again.
- Next: Cisco IOL-L2 node, Aruba AOS-CX, OpenSearch.
