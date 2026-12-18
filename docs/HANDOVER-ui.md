# Handover: Nodeus UI

Written for the next developer (or tool) who continues the interface from this repository.

## What Nodeus is

Nodeus is an internal network monitoring and diagnostics platform that replaces Nagios. It is built by Ideabase for the network at Sunway University. It reads two tools through their APIs: LibreNMS (what is live) and NetBox (what is intended). It never touches network devices.

Current state: a working dashboard, a data layer, a lab to test against, and a proof of concept for an AI assistant. The interface is the part that needs the most work.

## Where things are

| Path | What it is |
| --- | --- |
| `dashboard/server.py` | Small web server. Routes: `/api/state`, `/api/events`, `/api/device/<id>`, `/api/trace`, `/api/login`, `/api/logout`, `/api/move` |
| `dashboard/static/` | The whole front end: `index.html`, `app.js` (849 lines), `tree.js` (topology), `app.css`. No build step, no framework |
| `dashboard/nodeus_data/` | Data layer with no web code. `sources.py` reads LibreNMS and NetBox. `cache.py` builds the view. `netbox_write.py` is the only write path |
| `dashboard/campus3d.py` | Serves the 3D campus viewer (see below) |
| `dashboard/README.md` | Run instructions, pages, settings, limits. Read this first |
| `dashboard/test_nodeus.py` | Self-check. Run `python3 test_nodeus.py` |
| `mockups/theme-a.html`, `theme-b.html`, `theme-c.html` | Three visual directions for a restyle |
| `lab/` | Simulated network and tools used for testing |
| `docs/poc-report.docx` and `.pdf` | Proof-of-concept report for the AI assistant, with the design for running it at Sunway |

Pages today: Overview, Devices, Topology, Campus map, Alerts, Drift, Logs, Trace (login needed), and Config backups (placeholder until a later phase).

## Your job, and what is out of scope

Your job is to refine the interface and make it look and behave the way the owner wants. Take the owner's instructions in chat as the brief; the mockups in `mockups/` are starting points, not the final answer.

You cannot run the services behind Nodeus: LibreNMS, NetBox, the Containerlab lab, the SNMP/SSH polling or the local AI model. So:

- Work against sample data only. Add or extend a fixture mode and mock data so every screen can be seen without the services.
- Do not delete, replace or rewrite the Python backend in `dashboard/` (`server.py`, `nodeus_data/`, `campus3d.py`, `test_nodeus.py`) or anything in `lab/`, `sync/`, `engines/` or `desktop/`. They are the real backend and they are tested against the real tools. If you need a TypeScript server to preview the UI, keep it as a separate preview that does not replace them.
- Keep the same API shapes (`/api/state` and the others listed above), so the finished interface drops back onto the real backend.
- Do not invent data sources. If a screen needs data that does not exist yet, mark it as sample data on screen.
- The 3D campus map: build a made-up demo campus (simple blocks, two floors each) that follows the message contract below, so the toggle can be tested. The real map folder stays on the owner's PC.

## Rules that must hold

1. The dashboard must never write to network devices. The one write is setting a device's NetBox location, and only for a logged-in Ideabase engineer.
2. Never send SNMP credentials, passwords or device secrets to the browser. `sources.py` only lets allowlisted fields through. Keep it that way.
3. Nothing loads from the internet at run time. Fonts and scripts are served locally.
4. Sunway data stays out of Git: no floor plans, no real switch or building names, no real addresses. Use made-up data for demos.
5. Commits are by the repository owner only. No co-author lines and no tool names in files or commit messages.

## The 3D campus map is missing by design

The 3D view does not appear after you clone the repository because its files are not in it. The viewer pages and floor geometry describe Sunway's buildings, so they are kept outside Git. `dashboard/README.md` explains the folder it expects (`NODEUS_CAMPUS_DIR`, holding `campus/` and `3d/`, with Three.js in `campus/vendor/`).

Do not ask for the real geometry and do not upload it to any outside service. To work on the 3D view without it:

- Build a small made-up campus (a few boxes as buildings, two floors each) in the same folder layout, with a `campus/campus.json`, and point `NODEUS_CAMPUS_DIR` at it.
- Keep to the message contract below, so the real viewer and your demo behave the same.

Contract between the dashboard and the viewer (`postMessage`):

- Dashboard sends `{type: "nodeus:switches", v: 1, buildings: {nb: {G: [{name, status}]}}}` on load, on each refresh, and when the viewer posts `{type: "nodeus:ready"}`.
- Building keys are `nb`, `sb`, `nub`, `eb`, `gc`. Floor names have no word "Level". There are no x/y positions.
- On a click the viewer posts `{type: "nodeus:select", name}` (switch or access point name, any case). The dashboard shows the details in its own panel, so addresses never enter the frame.
- The viewer is served on its own port (8091, 127.0.0.1 only) so it cannot read the dashboard API or use an engineer's login.

## Running without the real tools

The dashboard expects LibreNMS and NetBox. Without Docker and the lab, there is no live data. The simplest way to work on the interface is a fixture mode: have `server.py` return a saved JSON for `/api/state` when an environment variable is set. This does not exist yet. The shape of `/api/state` is built in `nodeus_data/cache.py`; read it before designing a fixture.

## Direction for the interface

Nodeus is moving toward the plan below. Design the screens with it in mind, but do not build the backend parts unless asked.

- Phase 1: ping reachability and read-only SSH polling. No SNMP, no switch configuration changes. Alerts come from ping failures and polled interface, error, neighbour, CPU, memory and log data.
- Phase 2 (optional): passive listening to central syslog or SNMP traps if the network already forwards them.
- Phase 3: human-approved fixes only. Any change shows the commands and the undo steps, and waits for an engineer to approve.
- AI: an engineer asks a question or opens an alert, the app asks the AI service for suggested commands or a summary, checks them against fixed safety rules, shows them, and runs them only after approval. The AI never holds passwords and never reaches a device itself. See section 8 of the PoC report.
- Reports (PDF, Word, Excel) are generated inside Nodeus from structured results, not by the AI.

Screens worth designing: an engineer question box with suggested commands, an approval panel (commands, undo steps, approve or reject), an audit trail of who asked and who approved, and a "link to AI service" status with a switch to turn it off.

## Open work

- Restyle: pick one of the three mockup themes or a new one, then apply it to `app.css`.
- Fixture mode for `server.py` (above).
- The Config backups page.
- Mobile and small-screen layout.
- Anything in `dashboard/README.md` under Limits.

## Checks before handing back

- `python3 dashboard/test_nodeus.py` passes.
- No external URLs in `dashboard/static/`.
- No real Sunway names, addresses or floor data in anything you add.
