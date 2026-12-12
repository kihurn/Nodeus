# Lab platform (tools first): design

Date: 2026-12-12 · Owner: Ki Hurn

## Intent

Prove the open-source tools can discover, map and trace a mixed-vendor network before any AI work. The tools are the AI's context later: without accurate inventory, versions and topology, the AI is slow and error-prone. This lab runs only on the Windows desktop, never on a real network.

## Goals

- Lab rebuildable from a Git repo (topology file + compose files + README).
- LibreNMS discovers every lab switch, reads its OS version, and draws the topology from LLDP.
- Netdisco traces a test PC's MAC to the right switch port.
- Version tracking: each device's OS version is recorded and a change is visible (LibreNMS device inventory now; Oxidized config diffs later). This later decides which per-version CLI templates get written.

## Non-goals (this round)

- The AI layer, Ollama, and the `nodeus` AI assistant.
- Vendor CLI templates and port changes (wait until real switch versions are known from LibreNMS).
- Client dashboard, OpenSearch, Sangfor/snmpsim.

## Anti-goals

- Touching any real network, including Sunway's.
- Breaking or stopping the user's existing Docker Desktop containers (RustDesk hbbs/hbbr, searxng).
- Real credentials in Git.

## Constraints

- Windows 11 Pro build 26300 (Insider), Ryzen 5 7500F, 32GB RAM, RTX 4070 Super.
- WSL2 Ubuntu-24.04 exists, `/dev/kvm` available. Docker Desktop also runs in WSL and shares the WSL VM memory.
- Start small: stay well under ~22GB for WSL total.
- Open-source engines run unmodified; no Graylog.

## Approaches considered

| | Approach | Trade-off |
| --- | --- | --- |
| **A (picked)** | Docker Engine + Containerlab inside Ubuntu; Netdisco + LibreNMS first; Linux nodes acting as switches; add NetBox, Oxidized, then vendor VMs | Cheapest, works now; no vendor CLI realism until images arrive (acceptable: templates come later) |
| B | All five engines + Aruba AOS-CX VMs from day one | More realism, ~15–20GB, blocked on image |
| C | Engines in Docker Desktop, Containerlab in Ubuntu | Reuses Docker, but engines and lab sit in different network spaces |

Picked A because the user wants to start small, and the CLI mismatch does not matter until real versions are known.

## Design

**Platform**
- `.wslconfig`: memory cap (start ~16GB, raise to 22GB if needed), `nestedVirtualization=true`. Needs user OK and `wsl --shutdown`, which also restarts Docker Desktop's containers.
- Docker Engine (apt) inside Ubuntu-24.04, separate from Docker Desktop. Containerlab from its official install script.

**Lab topology v1 (`lab/topology.clab.yml`)**
- `core1`, `acc1`, `acc2`: Linux containers acting as switches (bridge with VLAN filtering, `snmpd` read-only SNMPv2c/v3, `lldpd` with SNMP agent so LLDP-MIB is exposed).
- `pc1`–`pc3`: Linux hosts on access VLANs 10/20.
- Containerlab management network reachable by the engines (engines attach to the same Docker network).

**Engines (`engines/` compose files, official images, unmodified)**
1. Netdisco: SNMP discovery, MAC/ARP tables, port trace.
2. LibreNMS: discovery, OS version, LLDP topology map.
3. Then NetBox (inventory, virtual chassis for stacks) and Oxidized (config backup + diffs, secret masking on).
4. OpenSearch: later.

**Stacked switches**
- Real Sunway access switches may be stacks (e.g. 3 Dell switches, 1 management IP).
- Model: one device with members (NetBox virtual chassis; LibreNMS shows members via ENTITY-MIB).
- Port names carry the member number (`Gi2/0/5`); trace and future rule checks must parse member/slot/port.
- Containerlab cannot emulate stacking: test with recorded/synthetic SNMP data later.

**Repo**
- Git repo at `D:\Projects\IdeabaseNetwork` (lab + docs). Ideabase CLI code later in its own repo.
- `.env` (gitignored) for lab SNMP community and admin passwords; `.env.example` committed.

## Gate

Trace pc1's MAC to `acc1`'s port in Netdisco; LibreNMS shows all 3 switches, their OS version, and an LLDP map. RAM within budget.

## Left to the builder

- Exact image tags, ports, and compose layout.
- Whether Linux "switches" use plain bridge + snmpd or a routing image (e.g. FRR) — whichever exposes BRIDGE-MIB/Q-BRIDGE-MIB MAC tables cleanly to Netdisco.

## Open (survey, not blocking)

- Which Dell models and OS (N-series DNOS6 stacks vs OS10).
- Huawei S-series versions and stack (iStack/CSS) use.
