import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export interface ResetUserMfaInput {
  dbPath: string;
  email: string;
  reason?: string;
  actorLabel?: string;
}

export interface ResetUserMfaResult {
  ok: true;
  userId: string;
  email: string;
  twoFactorRowsRemoved: number;
  passkeysRemoved: number;
  sessionsRevoked: number;
  auditId: string;
}

function tableExists(db: Database.Database, name: string): boolean {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(name) as { name: string } | undefined;
  return Boolean(row);
}

/**
 * Physical-host-only emergency MFA recovery helper.
 * Runs inside a single SQLite transaction:
 *  - disables twoFactorEnabled on target user
 *  - deletes target user's twoFactor and passkey records
 *  - revokes ALL active sessions for the user (forcing fresh sign-in + MFA re-enrollment)
 *  - appends an immutable `admin_mfa_reset_cli` entry to security_audit_log
 */
export function resetUserMfa(input: ResetUserMfaInput): ResetUserMfaResult {
  const resolvedDb = path.resolve(input.dbPath);
  if (!fs.existsSync(resolvedDb)) {
    throw new Error(`SQLite database not found: ${resolvedDb}`);
  }
  const normalizedEmail = (input.email || "").trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("A valid --email address is required.");
  }

  const reason = (input.reason || "physical host emergency recovery").trim().slice(0, 180);
  const actorLabel = (input.actorLabel || "local-cli-operator").trim().slice(0, 80);

  const db = new Database(resolvedDb);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  try {
    if (!tableExists(db, "user")) {
      throw new Error("Auth schema not initialized in database (missing \"user\" table).");
    }

    const tx = db.transaction((): ResetUserMfaResult => {
      const user = db
        .prepare(`SELECT id, email FROM "user" WHERE lower(email) = ?`)
        .get(normalizedEmail) as { id: string; email: string } | undefined;

      if (!user) {
        throw new Error(`No user found with email: ${normalizedEmail}`);
      }

      db.prepare(`UPDATE "user" SET twoFactorEnabled = 0 WHERE id = ?`).run(user.id);

      let twoFactorRowsRemoved = 0;
      if (tableExists(db, "twoFactor")) {
        twoFactorRowsRemoved = db
          .prepare(`DELETE FROM "twoFactor" WHERE userId = ?`)
          .run(user.id).changes;
      }

      let passkeysRemoved = 0;
      if (tableExists(db, "passkey")) {
        passkeysRemoved = db
          .prepare(`DELETE FROM "passkey" WHERE userId = ?`)
          .run(user.id).changes;
      }

      let sessionsRevoked = 0;
      if (tableExists(db, "session")) {
        sessionsRevoked = db
          .prepare(`DELETE FROM "session" WHERE userId = ?`)
          .run(user.id).changes;
      }

      const auditId = crypto.randomUUID();
      if (tableExists(db, "security_audit_log")) {
        db.prepare(
          `INSERT INTO security_audit_log (
            id, created_at, actor_user_id, actor_email, action, target, ip_address, outcome, metadata_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          auditId,
          new Date().toISOString(),
          null,
          actorLabel,
          "admin_mfa_reset_cli",
          user.email,
          "local-host",
          "success",
          JSON.stringify({
            targetUserId: user.id,
            twoFactorRowsRemoved,
            passkeysRemoved,
            sessionsRevoked,
            reason,
          }),
        );
      }

      return {
        ok: true,
        userId: user.id,
        email: user.email,
        twoFactorRowsRemoved,
        passkeysRemoved,
        sessionsRevoked,
        auditId,
      };
    });

    return tx();
  } finally {
    db.close();
  }
}
