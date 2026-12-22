# Nodeus Production Deployment Guide

Nodeus ships as a hardened two-container stack (**`nodeus-gateway`** + **`discovery-worker`**) controlled by the thin `nodeus` CLI wrapper.

## 1. Supported Production Target
- **Primary target:** **Linux Docker Engine** or **Podman Compose**.
- **Commercial licensing & NAT note:** Docker Desktop may require a commercial license for larger organizations. On macOS, Windows, and WSL2, container NAT blocks Layer-2 ARP/CDP/ICMP discovery—use routed L3 seed crawling for evaluation, and deploy on a Linux host or VM for 24/7 production.

## 2. Quickstart (Linux)
```bash
npm ci && npm run cli:build && npm link   # once, in the repo
nodeus start                              # first start also creates the secrets
```
By default:
- `nodeus-gateway` binds **strictly to `127.0.0.1:3000`**. It has no route to the internet unless started with `--with-egress`.
- Open it and create the admin account **before** exposing it on the LAN: the first visitor becomes admin.
- `discovery-worker` is the only container attached to `nodeus_mgmt_egress`, with zero host ports, zero SQLite mount, and zero `NODEUS_MASTER_KEY` / `BETTER_AUTH_SECRET` access.

Optional composable overlays:
```bash
nodeus start --with-presidio   # Adds local Presidio PII sidecar on nodeus_backend (zero host ports)
nodeus start --with-egress     # Grants outbound egress to nodeus-gateway for remote AI/SMTP/webhooks
nodeus demo --port 3001        # Ephemeral tmpfs demo sandbox (never touches live volume)
```

## 3. Restricting `nodeus_mgmt_egress` to Approved RFC1918 CIDRs
Limit outbound traffic from the discovery worker bridge on the Linux host firewall so it can only reach approved switch management VLANs:

```bash
# Example iptables DOCKER-USER rules (replace bridge name and CIDRs with yours)
sudo iptables -I DOCKER-USER -o br-nodeus-mgmt -d 10.10.0.0/21 -j RETURN
sudo iptables -I DOCKER-USER -o br-nodeus-mgmt -d 172.16.10.0/24 -j RETURN
sudo iptables -A DOCKER-USER -o br-nodeus-mgmt -j DROP
```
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
- **`nodeus key-escrow`**: exports `NODEUS_MASTER_KEY` into a separate `.escrow` envelope.
- **Custody rule:** Store `.nbak` backups and `.escrow` master-key archives in **separate locations** with different owners/access controls.
- **`nodeus restore-verify <archive>`**: verifies decryption, GCM auth tag, SHA-256 checksum, and SQLite `PRAGMA integrity_check` without touching the live database.
- **`nodeus upgrade`**: backs up, rebuilds from the current checkout, and goes back to the previous images if `/api/health` fails. Backup, upgrade and MFA reset need Nodeus to be running.

## 6. Administrator Recovery (Physical Host Only)
```bash
nodeus admin create
```
Asks for an email and password, then makes an administrator. For an existing account it sets the new password and signs out its sessions; MFA stays on.

```bash
nodeus admin reset-mfa --email admin@company.com
```
Clears TOTP/passkeys, immediately revokes **all** active sessions, and appends an immutable `admin_mfa_reset_cli` entry to `security_audit_log`. The user must sign in fresh and re-enroll MFA before making changes.

## 7. CLI Distribution Hygiene
Verify release artifact checksums (`sha256sum -c SHA256SUMS`) before installing on corporate hosts. Avoid piping unverified remote scripts into a shell (`curl | sh`).
