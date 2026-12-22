import crypto from "node:crypto";
import { db } from "./db.js";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;
const ENVELOPE_VERSION = "v1";
// Ensure settings & encrypted secrets tables exist in SQLite.
db.exec(`
  CREATE TABLE IF NOT EXISTS nodeus_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT
  );
  CREATE TABLE IF NOT EXISTS nodeus_secrets (
    key TEXT PRIMARY KEY,
    envelope TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT
  );
`);
function decodeMasterKey(rawBase64) {
    const trimmed = rawBase64.trim();
    if (!trimmed)
        return null;
    try {
        const decoded = Buffer.from(trimmed, "base64");
        if (decoded.length !== KEY_BYTES)
            return null;
        // Reject non-canonical base64 strings that silently strip garbage characters
        const reencoded = decoded.toString("base64").replace(/=+$/, "");
        if (reencoded !== trimmed.replace(/=+$/, ""))
            return null;
        return decoded;
    }
    catch {
        return null;
    }
}
export function createCryptoVault(rawKeyBase64, options) {
    const isProd = options?.isProd ?? process.env.NODE_ENV === "production";
    const warn = options?.warn ?? ((msg) => console.warn(msg));
    const candidate = decodeMasterKey(rawKeyBase64 ?? "");
    let masterKey;
    let persistent;
    if (candidate) {
        masterKey = candidate;
        persistent = true;
    }
    else if (isProd) {
        throw new Error("[vault] NODEUS_MASTER_KEY must be set to a valid 32-byte base64 key in production. Generate with: openssl rand -base64 32");
    }
    else {
        warn("[vault] WARNING: NODEUS_MASTER_KEY is missing or invalid (expected 32 bytes base64). Using an ephemeral in-memory key for this dev session — saved encrypted secrets will NOT survive restart.");
        masterKey = crypto.randomBytes(KEY_BYTES);
        persistent = false;
    }
    return {
        encryptSecret(plaintext, aad) {
            const iv = crypto.randomBytes(IV_BYTES);
            const cipher = crypto.createCipheriv("aes-256-gcm", masterKey, iv);
            if (aad) {
                cipher.setAAD(Buffer.from(aad, "utf8"));
            }
            const ciphertext = Buffer.concat([
                cipher.update(plaintext, "utf8"),
                cipher.final(),
            ]);
            const authTag = cipher.getAuthTag();
            return `${ENVELOPE_VERSION}:${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
        },
        decryptSecret(envelope, aad) {
            const parts = envelope.split(":");
            if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
                throw new Error("[vault] Invalid secret envelope format.");
            }
            const iv = Buffer.from(parts[1], "base64");
            const authTag = Buffer.from(parts[2], "base64");
            const ciphertext = Buffer.from(parts[3], "base64");
            if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
                throw new Error("[vault] Corrupted secret envelope metadata.");
            }
            const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, iv);
            if (aad) {
                decipher.setAAD(Buffer.from(aad, "utf8"));
            }
            decipher.setAuthTag(authTag);
            const plaintext = Buffer.concat([
                decipher.update(ciphertext),
                decipher.final(),
            ]);
            return plaintext.toString("utf8");
        },
        isPersistent() {
            return persistent;
        },
        maskSecretStatus(envelope) {
            if (!envelope || typeof envelope !== "string") {
                return { configured: false, version: null, last4: null };
            }
            const validPrefix = envelope.startsWith(`${ENVELOPE_VERSION}:`) && envelope.split(":").length === 4;
            return {
                configured: validPrefix,
                version: validPrefix ? "v1" : null,
                last4: null,
            };
        },
    };
}
const defaultVault = createCryptoVault(process.env.NODEUS_MASTER_KEY);
export function encryptSecret(plaintext, aad) {
    return defaultVault.encryptSecret(plaintext, aad);
}
export function decryptSecret(envelope, aad) {
    return defaultVault.decryptSecret(envelope, aad);
}
export function isVaultPersistent() {
    return defaultVault.isPersistent();
}
export function maskSecretStatus(envelope) {
    return defaultVault.maskSecretStatus(envelope);
}
// Parameterized SQLite helpers for settings & encrypted secrets
const getSettingStmt = db.prepare(`SELECT value_json, updated_at, updated_by FROM nodeus_settings WHERE key = ?`);
const upsertSettingStmt = db.prepare(`
  INSERT INTO nodeus_settings (key, value_json, updated_at, updated_by)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET
    value_json = excluded.value_json,
    updated_at = excluded.updated_at,
    updated_by = excluded.updated_by
`);
const getSecretStmt = db.prepare(`SELECT envelope, updated_at, updated_by FROM nodeus_secrets WHERE key = ?`);
const upsertSecretStmt = db.prepare(`
  INSERT INTO nodeus_secrets (key, envelope, updated_at, updated_by)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET
    envelope = excluded.envelope,
    updated_at = excluded.updated_at,
    updated_by = excluded.updated_by
`);
const deleteSecretStmt = db.prepare(`DELETE FROM nodeus_secrets WHERE key = ?`);
export function getSettingJson(key) {
    const row = getSettingStmt.get(key);
    if (!row)
        return null;
    try {
        return JSON.parse(row.value_json);
    }
    catch {
        return null;
    }
}
export function setSettingJson(key, value, updatedBy) {
    upsertSettingStmt.run(key, JSON.stringify(value), new Date().toISOString(), updatedBy);
}
export function getEncryptedSecretEnvelope(key) {
    const row = getSecretStmt.get(key);
    return row?.envelope ?? null;
}
export function readDecryptedSecret(key) {
    const env = getEncryptedSecretEnvelope(key);
    if (!env)
        return null;
    return decryptSecret(env, `nodeus_secrets:${key}`);
}
export function writeEncryptedSecret(key, plaintext, updatedBy) {
    const envelope = encryptSecret(plaintext, `nodeus_secrets:${key}`);
    upsertSecretStmt.run(key, envelope, new Date().toISOString(), updatedBy);
}
export function deleteEncryptedSecret(key) {
    deleteSecretStmt.run(key);
}
