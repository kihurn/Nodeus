import crypto from "node:crypto";
import { db } from "./db.js";

export type AuditOutcome = "success" | "denied" | "failure";

export interface AuditEntryInput {
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  target?: string | null;
  ipAddress?: string | null;
  outcome: AuditOutcome;
  metadata?: Record<string, unknown>;
}

export interface AuditLogRow {
  id: string;
  created_at: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  target: string | null;
  ip_address: string | null;
  outcome: string;
  metadata_json: string;
}

const REDACTED_KEY_RE =
  /password|secret|token|cookie|authorization|totp|backup|credential|private.?key|uri/i;

function sanitizeMetadata(meta?: Record<string, unknown>): string {
  if (!meta) return "{}";
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (REDACTED_KEY_RE.test(key)) continue;
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      safe[key] = typeof value === "string" ? value.slice(0, 200) : value;
    } else if (Array.isArray(value)) {
      safe[key] = value
        .slice(0, 12)
        .filter((v) => typeof v === "string" || typeof v === "number")
        .map((v) => (typeof v === "string" ? v.slice(0, 120) : v));
    }
  }
  return JSON.stringify(safe);
}

const insertStmt = db.prepare(`
  INSERT INTO security_audit_log (
    id, created_at, actor_user_id, actor_email, action, target, ip_address, outcome, metadata_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const listStmt = db.prepare(`
  SELECT id, created_at, actor_user_id, actor_email, action, target, ip_address, outcome, metadata_json
  FROM security_audit_log
  ORDER BY created_at DESC
  LIMIT ? OFFSET ?
`);

const countStmt = db.prepare(`SELECT COUNT(*) AS total FROM security_audit_log`);

export function recordAuditEvent(input: AuditEntryInput): void {
  try {
    insertStmt.run(
      crypto.randomUUID(),
      new Date().toISOString(),
      input.actorUserId ?? null,
      input.actorEmail ?? null,
      input.action.slice(0, 80),
      input.target ? input.target.slice(0, 160) : null,
      input.ipAddress ? input.ipAddress.slice(0, 64) : null,
      input.outcome,
      sanitizeMetadata(input.metadata),
    );
  } catch (err) {
    console.error("[security-audit] failed to write audit log:", err);
  }
}

export function listAuditEvents(limit = 50, offset = 0): {
  items: AuditLogRow[];
  total: number;
  limit: number;
  offset: number;
} {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.floor(offset));
  const items = listStmt.all(safeLimit, safeOffset) as AuditLogRow[];
  const row = countStmt.get() as { total: number } | undefined;
  return {
    items,
    total: row?.total ?? 0,
    limit: safeLimit,
    offset: safeOffset,
  };
}
