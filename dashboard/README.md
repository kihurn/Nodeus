# Nodeus dashboard

Sunway-facing view of the network. Reads LibreNMS (live) and NetBox (intended) through their APIs.
It never touches network devices. It only reads the tools, with one exception: a logged-in Ideabase engineer can set which NetBox location a device is in (`nodeus_data/netbox_write.py`).

## Run

Needs the tools running (lab: `sh start.sh`; desktop: `sh desktop/start.sh`) and the repo `.env`.

```sh
cd dashboard
docker compose --env-file ../.env up -d --build
```

Open http://localhost:8090. Self-check: `python3 test_nodeus.py`.

## 3D campus view
Set `NODEUS_CAMPUS_DIR` to the folder holding `campus/` and `3d/` (an absolute path; the files are floor
geometry, so they stay outside Git). The Campus map then gets a 2D/3D toggle. The viewer is served on
`127.0.0.1:8091` only, and loads nothing from the internet: Three.js sits in `campus/vendor/` of that folder.

The viewer cannot call the API. The dashboard posts it `{type: "nodeus:switches", v: 1, buildings: {nb: {G: [{name, status}]}}}`
on load, on each refresh, and when the viewer posts `{type: "nodeus:ready"}` to its parent. Buildings `nb`, `sb`, `nub`,
`eb`, `gc`; floors without the word "Level". There are no x/y positions.
To show details on a click, the viewer posts `{type: "nodeus:select", name}` (switch or access point name, any case) to its
parent; the dashboard shows them in its own panel, so addresses never enter the frame.

## Pages

Overview, Devices, Topology and Campus map (click to open a building, floor or switch; the view zooms to it, nothing scrolls), Alerts (with the new-device queue after login), Drift, Logs (LibreNMS event log), and Trace after Ideabase login.
Config backups shows "not connected yet" until phase 2.

## Settings (`.env`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `IDEABASE_PASSWORD` | empty (login off) | Ideabase login, needed for Trace and for moving devices (drag a box onto a building or floor, or use the panel) |
| `GUI_BIND` | `127.0.0.1` | Where the page listens. Without login it shows every IP and MAC: decide access control before changing this |
| `NODEUS_REFRESH` | `60` | Seconds between reads of the tools |
| `NODEUS_MEM` | `128m` | Container memory limit |

## Data layer

`nodeus_data/` has no web code, so the `nodeus` CLI can import it:

```python
from nodeus_data import Cache
cache = Cache()
cache.refresh()
cache.view["drift"]
```

Only allowlisted fields leave `sources.py`: the LibreNMS device API also returns SNMP credentials.

## Limits

- LibreNMS has no alert rules by default, so it raises no alerts. Unreachable devices still show.
- "Seen for" counts from when the dashboard first saw the problem.
- Links update as often as LibreNMS discovery runs.
- Topology layers follow NetBox device roles (`firewall`, `core`, ...). Without them the busiest switch is the top.
- Fonts come from the Alpine `font-inter` and `font-jetbrains-mono` packages (OFL), added at build time.
