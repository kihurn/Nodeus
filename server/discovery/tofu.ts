import crypto from "node:crypto";
import { db } from "../db.js";
import { recordAuditEvent } from "../security-audit.js";
import type { SshHostKeyRow } from "./db.js";

export interface TofuVerifyResult {
  allowed: boolean;
  status: "pinned" | "drift_alert";
  changed: boolean;
  firstSeen: boolean;
  row: SshHostKeyRow;
  message: string;
}

export function listSshHostKeys(): SshHostKeyRow[] {
  return db
    .prepare(`SELECT * FROM ssh_host_keys ORDER BY status DESC, last_seen_at DESC`)
    .all() as SshHostKeyRow[];
}

export function getSshHostKeyByIp(hostIp: string): SshHostKeyRow | null {
  const row = db
    .prepare(`SELECT * FROM ssh_host_keys WHERE host_ip = ?`)
    .get(hostIp.trim()) as SshHostKeyRow | undefined;
  return row ?? null;
}

/** The last key an admin or first contact confirmed. During an alert the row holds the new, unconfirmed one. */
export function trustedFingerprint(hostIp: string): string | null {
  const row = getSshHostKeyByIp(hostIp);
  if (!row) return null;
  return row.status === "drift_alert" ? (row.previous_fingerprint_sha256 ?? "none") : row.fingerprint_sha256;
}

/**
 * Trust-On-First-Use (TOFU) host key verification.
 * - First seen: pins SHA-256 fingerprint and allows probing.
 * - Unchanged & pinned: updates last_seen_at and allows probing.
 * - Existing drift_alert: blocks probing until admin explicitly re-trusts.
 * - Mismatched fingerprint: switches to drift_alert, records previous fingerprint,
 *   blocks automated SSH probing, and writes an audit event.
 */
export function verifyOrPinSshHostKey(input: {
  hostIp: string;
  hostname?: string | null;
  keyType?: string;
  fingerprintSha256: string;
  actor?: { userId?: string | null; email?: string | null; ipAddress?: string | null };
}): TofuVerifyResult {
  const hostIp = input.hostIp.trim();
  const fingerprint = input.fingerprintSha256.trim();
  const keyType = (input.keyType || "ssh-ed25519").trim().slice(0, 48);
  const hostname = input.hostname ? input.hostname.trim().slice(0, 128) : null;
  const now = new Date().toISOString();

  const existing = getSshHostKeyByIp(hostIp);
  if (!existing) {
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO ssh_host_keys (
        id, host_ip, hostname, key_type, fingerprint_sha256, status,
        first_seen_at, last_seen_at, last_verified_by, previous_fingerprint_sha256
      ) VALUES (?, ?, ?, ?, ?, 'pinned', ?, ?, ?, NULL)`,
    ).run(id, hostIp, hostname, keyType, fingerprint, now, now, input.actor?.email ?? null);

    const row = getSshHostKeyByIp(hostIp)!;
    recordAuditEvent({
      actorUserId: input.actor?.userId,
      actorEmail: input.actor?.email,
      action: "ssh_host_key_pinned",
      target: hostIp,
      ipAddress: input.actor?.ipAddress,
      outcome: "success",
      metadata: { keyType, hostname: hostname ?? "" },
    });

    return {
      allowed: true,
      status: "pinned",
      changed: false,
      firstSeen: true,
      row,
      message: "First-time SSH host key pinned (TOFU).",
    };
  }

  if (existing.status === "drift_alert") {
    return {
      allowed: false,
      status: "drift_alert",
      changed: existing.fingerprint_sha256 !== fingerprint,
      firstSeen: false,
      row: existing,
      message:
        "Automated SSH probing is blocked because this host has an unresolved host-key drift alert. An admin must re-trust it in Settings.",
    };
  }

  if (existing.fingerprint_sha256 === fingerprint) {
    db.prepare(
      `UPDATE ssh_host_keys
       SET last_seen_at = ?, hostname = COALESCE(?, hostname), key_type = ?
       WHERE id = ?`,
    ).run(now, hostname, keyType, existing.id);
    const updated = getSshHostKeyByIp(hostIp)!;
    return {
      allowed: true,
      status: "pinned",
      changed: false,
      firstSeen: false,
      row: updated,
      message: "SSH host key matches pinned fingerprint.",
    };
  }

  // Fingerprint mismatch -> raise drift_alert and preserve previous fingerprint
  db.prepare(
    `UPDATE ssh_host_keys
     SET status = 'drift_alert',
         previous_fingerprint_sha256 = fingerprint_sha256,
         fingerprint_sha256 = ?,
         key_type = ?,
         hostname = COALESCE(?, hostname),
         last_seen_at = ?
     WHERE id = ?`,
  ).run(fingerprint, keyType, hostname, now, existing.id);

  const alerted = getSshHostKeyByIp(hostIp)!;
  recordAuditEvent({
    actorUserId: input.actor?.userId,
    actorEmail: input.actor?.email,
    action: "ssh_host_key_drift_alert",
    target: hostIp,
    ipAddress: input.actor?.ipAddress,
    outcome: "denied",
    metadata: { hostname: hostname ?? "", keyType },
  });

  return {
    allowed: false,
    status: "drift_alert",
    changed: true,
    firstSeen: false,
    row: alerted,
    message:
      "SSH host key changed unexpectedly. Automated probing is blocked pending admin verification.",
  };
}

export function reTrustSshHostKey(
  id: string,
  actor: { userId?: string | null; email?: string | null; ipAddress?: string | null },
): SshHostKeyRow | null {
  const existing = db.prepare(`SELECT * FROM ssh_host_keys WHERE id = ?`).get(id) as
    | SshHostKeyRow
    | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE ssh_host_keys
     SET status = 'pinned',
         last_seen_at = ?,
         last_verified_by = ?
     WHERE id = ?`,
  ).run(now, actor.email ?? null, id);

  recordAuditEvent({
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "ssh_host_key_retrusted",
    target: existing.host_ip,
    ipAddress: actor.ipAddress,
    outcome: "success",
    metadata: { keyType: existing.key_type },
  });

  return db.prepare(`SELECT * FROM ssh_host_keys WHERE id = ?`).get(id) as SshHostKeyRow;
}
