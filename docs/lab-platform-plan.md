# Lab platform (tools first) Implementation Plan

**Goal:** A rebuildable WSL2 lab where Netdisco and LibreNMS discover three Linux "switches", read their versions, map LLDP, and trace a PC's MAC to its port.

**Architecture:** New dedicated WSL distro `ideabase-lab` on D: runs Docker Engine + Containerlab. Lab nodes and engines share one Docker network (`clab` mgmt) so engines reach the switches directly. Engines run from official images, unmodified, via compose files in this repo.

**Tech Stack:** WSL2 (2.6.1), Ubuntu 24.04, Docker Engine (apt), Containerlab, Alpine/Debian Linux nodes with `snmpd` + `lldpd`, Netdisco official images, LibreNMS official image + MariaDB + Redis.

**Spec:** `docs/lab-platform-design.md`

## Global Constraints

- Lab only. No route, scan or config pointing at any real network (Sunway included). Lab subnet `172.20.20.0/24` (Containerlab default mgmt).
- All repo files under `D:\Projects\IdeabaseNetwork`; WSL distro stored at `D:\VMs\WSL\ideabase-lab`.
- Do not touch existing distros `Ubuntu-24.04` or `docker-desktop`, nor Docker Desktop containers (hbbs, hbbr, searxng).
- WSL memory cap 16GB in `%USERPROFILE%\.wslconfig` (`nestedVirtualization=true`); raise to 22GB only if measured need.
- Secrets in `.env` (gitignored); commit `.env.example` only.
- Engines unmodified; no Graylog.
- Failure twice on one step: stop and report.

## Review Focus

1. Linux bridge does not expose BRIDGE-MIB / Q-BRIDGE-MIB in stock `snmpd` → Netdisco sees no MAC table. Task 3 spike proves or disproves this before engines are built on it.
2. WSL restart kills Docker Desktop containers briefly → expect them to auto-restart; check `docker ps` on Windows after.
3. Engines unable to reach lab nodes (different Docker networks) → Task 4/5 verify with `snmpwalk` from inside an engine container.
4. LibreNMS default 5-minute polling and full-subnet discovery → set discovery to explicit lab IPs only, so the habit carries to production.
5. Containerlab redeploy changes node MACs/IPs → pin mgmt IPs and node MACs in topology file so trace results are repeatable.

---

### Task 1: Repo and lab distro

**Files:**
- Create: `.gitignore` (`.env`, `*.log`, `clab-*/`), `.env.example`, `README.md` (rebuild steps)

- [ ] Step 1: `git init` in `D:\Projects\IdeabaseNetwork`; commit spec, plan, `.gitignore`.
- [ ] Step 2: Write `%USERPROFILE%\.wslconfig`: `[wsl2] memory=16GB`, `nestedVirtualization=true`. (Back up existing file if any; none exists today.)
- [ ] Step 3: `wsl --install Ubuntu-24.04 --name ideabase-lab --location D:\VMs\WSL\ideabase-lab --no-launch`, then create user non-interactively.
- [ ] Step 4: Verify: `wsl -l -v` shows `ideabase-lab` v2; `wsl -d ideabase-lab -- free -g` shows ≤16GB; `ls -l /dev/kvm` exists; Windows `docker ps` still lists hbbs, hbbr, searxng.

### Task 2: Docker Engine + Containerlab

- [ ] Step 1: Install Docker Engine from Docker's apt repo (look up current steps via docs); add user to `docker` group; enable `systemd=true` in `/etc/wsl.conf`.
- [ ] Step 2: Install Containerlab via official installer (look up current command).
- [ ] Step 3: Verify: `docker run --rm hello-world` OK; `containerlab version` prints.
- [ ] Step 4: Document install commands in `README.md`; commit.

### Task 3: Linux switch node + MAC-table spike

**Files:**
- Create: `lab/node/Dockerfile` (switch image: `snmpd`, `lldpd` with `-x` AgentX, `bridge-utils`/`iproute2`), `lab/node/snmpd.conf.tmpl`, `lab/node/entrypoint.sh`

- [ ] Step 1: Build image; run one node with a VLAN-filtering bridge and two veths.
- [ ] Step 2: From another container: `snmpwalk -v2c -c $LAB_SNMP_RO <node> 1.3.6.1.2.1.17.4.3` (BRIDGE-MIB dot1dTpFdb) and `1.3.6.1.2.1.17.7.1.2.2` (Q-BRIDGE dot1qTpFdb), and LLDP-MIB `1.0.8802.1.1.2`.
- [ ] Step 3: Pass = FDB entries returned. If empty, try a `pass_persist` bridge-MIB agent for net-snmp once. Still empty → STOP and report; fallback options: Arista cEOS image (user downloads, free account) or wait for Aruba AOS-CX image.
- [ ] Step 4: Commit.

### Task 4: Topology

**Files:**
- Create: `lab/topology.clab.yml`, `lab/configs/{core1,acc1,acc2,pc1,pc2,pc3}.sh`

- core1 ↔ acc1, core1 ↔ acc2 trunks (VLAN 10, 20); pc1 on acc1 VLAN 10, pc2 on acc1 VLAN 20, pc3 on acc2 VLAN 10.
- Pinned mgmt IPs: core1 .11, acc1 .12, acc2 .13; pinned PC MACs `02:00:00:00:00:0{1,2,3}`.
- core1 is the L3 gateway (SVI 10.10.10.1, 10.20.20.1) so its ARP table maps PC IP → MAC.
- `sysDescr` per node reports a distinct fake version string (e.g. `IdeabaseLab-Switch 1.0.0`) so version detection is testable.

- [ ] Step 1: `sudo containerlab deploy -t lab/topology.clab.yml`.
- [ ] Step 2: Verify: pc1 pings pc3 (same VLAN across core); pc1 pings 10.10.10.1; core1 FDB has trunk + PC MACs; LLDP neighbours visible on all switches.
- [ ] Step 3: Commit.

### Task 5: Netdisco

**Files:**
- Create: `engines/netdisco/compose.yml`, `engines/netdisco/deployment.yml` (SNMP community from env, `discover_only` = lab subnet)

- [ ] Step 1: Up official `netdisco-postgresql`, `netdisco-backend`, `netdisco-web` on Containerlab mgmt network (external `clab`).
- [ ] Step 2: Discover core1; let it follow LLDP to acc1/acc2; run macsuck + arpnip.
- [ ] Step 3: Verify: search `02:00:00:00:00:01` returns acc1, correct port, VLAN 10. Search pc1 IP returns same.
- [ ] Step 4: Commit.

### Task 6: LibreNMS

**Files:**
- Create: `engines/librenms/compose.yml` (librenms, dispatcher, mariadb, redis; on `clab` network)

- [ ] Step 1: Up stack; add core1, acc1, acc2 by IP via `lnms device:add` (no subnet autodiscovery).
- [ ] Step 2: Verify: all 3 devices up; OS version field shows the fake version strings; LLDP neighbours listed; network map shows core1–acc1, core1–acc2.
- [ ] Step 3: Version-change check: bump acc2's version string, redeploy acc2, rediscover; LibreNMS shows new version (eventlog entry).
- [ ] Step 4: Commit.

### Task 7: Rebuild check + RAM report

- [ ] Step 1: `containerlab destroy`, `docker compose down` both engines; rebuild from README steps only.
- [ ] Step 2: Verify Task 5/6 checks pass again; record `free -m` and `docker stats --no-stream` totals in README.
- [ ] Step 3: Commit.

Out of this plan (next): NetBox (virtual chassis for stacks), Oxidized, Aruba AOS-CX node, OpenSearch.
