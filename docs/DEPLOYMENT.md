# Nodeus Production Deployment Guide

Nodeus ships as a hardened two-container stack (**`nodeus-gateway`** + **`discovery-worker`**) controlled by the thin `nodeus` CLI wrapper.

## 1. Supported Production Target
- **Primary target:** **Linux Docker Engine** or **Podman Compose**.
- **Commercial licensing & NAT note:** Docker Desktop may require a commercial license for larger organizations. On macOS, Windows, and WSL2, container NAT blocks Layer-2 ARP/CDP/ICMP discovery—use routed L3 seed crawling for evaluation, and deploy on a Linux host or VM for 24/7 production.

## 2. Quickstart (Ubuntu or another Linux)
You need Git, Node.js 22.9 or newer, and Docker Engine with Compose v2 ([Docker's own Ubuntu guide](https://docs.docker.com/engine/install/ubuntu/); Ubuntu's own Node.js package is often too old). Let your user run Docker, then sign out and in again:
```bash
sudo usermod -aG docker "$USER"
```
In the Nodeus folder:
```bash
npm ci --ignore-scripts && npm run cli:build   # nothing is compiled here: Docker does that
sudo npm link          # makes the nodeus command
nodeus start           # first start also creates the secrets in ~/.nodeus
nodeus admin create    # your own administrator
```
Then open `http://localhost:3000`. Run `nodeus` as the same user every time, **never with `sudo`**: root has its own `~/.nodeus` with different secrets.

`nodeus start` remembers its options. Turn one off with, for example, `--with-egress off`. To move to another port: `nodeus init --port 3100`, then `nodeus start`.

By default:
- `nodeus-gateway` binds **strictly to `127.0.0.1:3000`**. It has no route to the internet unless started with `--with-egress`.
- Open it and create the admin account **before** exposing it on the LAN: the first visitor becomes admin.
- `discovery-worker` is the only container attached to `nodeus_mgmt_egress`, with zero host ports, zero SQLite mount, and zero `NODEUS_MASTER_KEY` / `BETTER_AUTH_SECRET` access.

Optional composable overlays:
```bash
nodeus start --with-presidio   # Adds local Presidio PII sidecar on nodeus_backend (zero host ports)
nodeus start --with-egress     # Grants outbound egress to nodeus-gateway for remote AI/SMTP/webhooks
nodeus demo --port 3001        # Ephemeral tmpfs demo sandbox (never touches live volume)
nodeus demo --stop
```

### Starting with an existing switch list and the 3D campus map
On the first page of the setup (Discovery), choose the switch list under **Existing switch list**. It adds the switches with their building and floor, and fills in the site name, subnets, starting switches and map setting. Check them and press **Save & Continue**, enter the read-only login, then scan.

- Nothing is contacted before the scan. Listed switches show as "Not checked" and raise no alarm.
- An address that answers the scan is watched from then on. One that never answers stays "Not checked": probably an old entry.
- Approving a scanned switch updates its entry on the list instead of adding it twice. The scan reads the real cable links; the list has none.
- Listed switches go to NetBox only after you approve them.

The file is JSON. Only `switches` with an `ip` is required:
```json
{"siteName": "Head office", "map": true, "cidrs": ["10.0.0.0/24"], "seedIps": ["10.0.0.1"],
 "switches": [{"hostname": "nb-level_1-sw_01", "ip": "10.0.0.11", "model": "", "building": "North Building", "floor": "1"}]}
```
A real list holds addresses, so keep it out of Git and carry it to the server yourself.

### Connecting NetBox, Oxidized and the AI
Add these lines to `~/.nodeus/nodeus.env` (not the `.env` in the repo, which is for development and the lab), then run `nodeus start` again:
```ini
NETBOX_URL=http://netbox.company.com
NETBOX_TOKEN=
# The NetBox site Nodeus reads and writes. Without this line it is "Lab".
NETBOX_SITE=
OXIDIZED_URL=http://oxidized.company.com:8888
AI_MODE=local
AI_BASE_URL=
AI_MODEL=
AI_API_KEY=
```
These run outside the Nodeus containers, so they need `nodeus start --with-egress`.

## 3. Restricting `nodeus_mgmt_egress` to Approved RFC1918 CIDRs
Limit outbound traffic from the discovery worker bridge on the Linux host firewall so it can only reach approved switch management VLANs:

```bash
# The last command ends up first in the list, so the DROP goes in first. Use your own ranges.
sudo iptables -I DOCKER-USER -i br-nodeus-mgmt -j DROP
sudo iptables -I DOCKER-USER -i br-nodeus-mgmt -d 172.16.10.0/24 -j RETURN
sudo iptables -I DOCKER-USER -i br-nodeus-mgmt -d 10.10.0.0/21 -j RETURN
sudo iptables -L DOCKER-USER -n -v    # check: RETURN lines above DROP
```
These rules are gone after a restart unless you save them (Ubuntu: `sudo apt install iptables-persistent`, then `sudo netfilter-persistent save`).
On nftables systems, apply the equivalent `forward` chain policy scoped to the `nodeus_mgmt_egress` bridge interface.

## 4. Company LAN / Domain Access (TLS Reverse Proxy)
Nodeus refuses `--bind-lan` without a valid company-managed FQDN:
```bash
nodeus start --bind-lan --domain nodeus.company.com
```
1. Add a single DNS `A` record pointing `nodeus.company.com` to the Linux host (no nameserver migration required).
2. Copy `deploy/Caddyfile.example` to `/etc/caddy/Caddyfile`, replace `nodeus.example.com`, and reload Caddy.
3. `--bind-lan --domain` automatically aligns `BETTER_AUTH_URL=https://<fqdn>` and `PASSKEY_RP_ID=<fqdn>` so WebAuthn Passkeys and `Secure` cookies work cleanly.

## 5. Encrypted Backups & Dual-Custody Rule
- **`nodeus backup`**: creates a WAL-safe encrypted `.nbak` SQLite snapshot using `better-sqlite3`'s online backup API (`scrypt` + `AES-256-GCM`). **Never** includes `NODEUS_MASTER_KEY`, `BETTER_AUTH_SECRET`, or `NODEUS_WORKER_TOKEN`.
- **`nodeus key-escrow`**: exports `NODEUS_MASTER_KEY` and `BETTER_AUTH_SECRET` into a separate `.escrow` envelope. Without it, a backup restored on a new machine has no readable switch logins and no working two-step login.
- **Custody rule:** Store `.nbak` backups and `.escrow` master-key archives in **separate locations** with different owners/access controls.
- **`nodeus restore-verify <archive>`**: verifies decryption, GCM auth tag, SHA-256 checksum, and SQLite `PRAGMA integrity_check` without touching the live database.
- **`nodeus restore <archive.nbak>`**: puts a backup in place of the current database, which is kept in the data volume as `nodeus.db.before-restore`. On a new machine, run `nodeus start` once and then add the keys as well: `nodeus restore <archive.nbak> --escrow <file.escrow>`. Try this once before you need it.
- **`nodeus upgrade`**: backs up, rebuilds from the current checkout, and goes back to the previous images if `/api/health` fails. Backup, upgrade and MFA reset need Nodeus to be running.

To upgrade (use `nodeus upgrade`, because `nodeus start` also rebuilds but makes no backup):
```bash
git pull && npm ci --ignore-scripts && npm run cli:build && nodeus upgrade
```

## 6. Administrator Recovery (Physical Host Only)
```bash
nodeus admin create
```
Asks for an email and password, then makes an administrator. For an existing account it sets the new password and signs out its sessions; MFA stays on.

```bash
nodeus admin reset-mfa --email admin@company.com
```
Clears TOTP/passkeys, immediately revokes **all** active sessions, and appends an immutable `admin_mfa_reset_cli` entry to `security_audit_log`. The user must sign in fresh and re-enroll MFA before making changes.
