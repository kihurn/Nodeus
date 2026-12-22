import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const resolvedDbPath = path.resolve(
  process.cwd(),
  process.env.NODEUS_DB_PATH || "./data/nodeus.db",
);

fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });

export const dbPath = resolvedDbPath;
export const db = new Database(resolvedDbPath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Append-only security audit log table
db.exec(`
  CREATE TABLE IF NOT EXISTS security_audit_log (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    actor_user_id TEXT,
    actor_email TEXT,
    action TEXT NOT NULL,
    target TEXT,
    ip_address TEXT,
    outcome TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_security_audit_created_at
    ON security_audit_log (created_at DESC);
`);
