import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";

const MAGIC_BACKUP = Buffer.from("NODEUSBAK1", "ascii"); // 10 bytes
const MAGIC_ESCROW = Buffer.from("NODEUSESC1", "ascii"); // 10 bytes
const AUTH_TAG_BYTES = 16;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const ARCHIVE_VERSION = 1;

export interface BackupMetadataHeader {
  version: number;
  kind: "db_backup" | "key_escrow";
  createdAt: string;
  schemaVersion: number;
  dbSizeBytes: number;
  sha256: string;
  kdf: {
    alg: "scrypt";
    N: number;
    r: number;
    p: number;
  };
  salt: string;
  iv: string;
  custodyNote: string;
}

export interface CreateBackupOptions {
  dbPath: string;
  outPath: string;
  passphrase: string;
  excludeKeys?: string[];
}

export interface CreateBackupResult {
  outPath: string;
  sizeBytes: number;
  sha256: string;
  schemaVersion: number;
  dbSizeBytes: number;
  createdAt: string;
}

export interface VerifyBackupResult {
  ok: true;
  metadata: BackupMetadataHeader;
  integrityCheck: string;
  sha256: string;
  /** The plain database, for a restore. */
  db: Buffer;
}

export interface ExportKeyEscrowOptions {
  masterKey: string;
  /** Without it, restored two-step login codes stop working. */
  authSecret?: string;
  outPath: string;
  passphrase: string;
}

export interface VerifyKeyEscrowResult {
  ok: true;
  masterKey: string;
  /** Missing in escrow files made before it was added. */
  authSecret?: string;
  metadata: BackupMetadataHeader;
}

function validatePassphrase(passphrase: string): void {
  if (typeof passphrase !== "string" || passphrase.length < 12) {
    throw new Error("Backup passphrase must be at least 12 characters long.");
  }
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(passphrase, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
}

function secureUnlink(filePath: string): void {
  try {
    if (!fs.existsSync(filePath)) return;
    const stat = fs.statSync(filePath);
    if (stat.isFile() && stat.size > 0 && stat.size <= 64 * 1024 * 1024) {
      const fd = fs.openSync(filePath, "r+");
      try {
        const zeros = Buffer.alloc(Math.min(stat.size, 65536));
        let offset = 0;
        while (offset < stat.size) {
          const chunk = Math.min(zeros.length, stat.size - offset);
          fs.writeSync(fd, zeros, 0, chunk, offset);
          offset += chunk;
        }
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
    fs.unlinkSync(filePath);
  } catch {
    // Best-effort cleanup; ignore missing temp file errors
  }
}

function assertNoForbiddenSecrets(
  headerJson: string,
  payloadBuf: Buffer,
  excludeKeys: string[],
): void {
  const candidates = new Set<string>();
  for (const envName of ["NODEUS_MASTER_KEY", "BETTER_AUTH_SECRET", "NODEUS_WORKER_TOKEN"]) {
    const val = (process.env[envName] || "").trim();
    if (val.length >= 12) candidates.add(val);
  }
  for (const raw of excludeKeys) {
    const val = (raw || "").trim();
    if (val.length >= 12) candidates.add(val);
  }

  for (const secret of candidates) {
    if (headerJson.includes(secret)) {
      throw new Error("Refusing to write backup: secret material detected in archive metadata.");
    }
    if (payloadBuf.includes(Buffer.from(secret, "utf8"))) {
      throw new Error("Refusing to write backup: secret material detected in SQLite snapshot.");
    }
  }
}

function writeEnvelope(
  magic: Buffer,
  metadata: BackupMetadataHeader,
  plaintextPayload: Buffer,
  passphrase: string,
  outPath: string,
): number {
  const salt = Buffer.from(metadata.salt, "base64");
  const iv = Buffer.from(metadata.iv, "base64");
  const key = deriveKey(passphrase, salt);

  const metaBuf = Buffer.from(JSON.stringify(metadata), "utf8");
  const metaLenBuf = Buffer.alloc(4);
  metaLenBuf.writeUInt32BE(metaBuf.length, 0);
  const aad = Buffer.concat([magic, metaLenBuf, metaBuf]);

  const compressed = zlib.gzipSync(plaintextPayload, { level: 6 });
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const finalBuf = Buffer.concat([aad, authTag, ciphertext]);
  const tmpOut = `${path.resolve(outPath)}.tmp-${crypto.randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(tmpOut, finalBuf, { mode: 0o600 });
    fs.renameSync(tmpOut, path.resolve(outPath));
    try {
      fs.chmodSync(path.resolve(outPath), 0o600);
    } catch {
      // Non-POSIX filesystems ignore chmod
    }
  } catch (err) {
    secureUnlink(tmpOut);
    throw err;
  }
  return finalBuf.length;
}

function readAndDecryptEnvelope(
  archivePath: string,
  expectedMagic: Buffer,
  passphrase: string,
): { metadata: BackupMetadataHeader; plaintext: Buffer } {
  const resolved = path.resolve(archivePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Archive not found: ${resolved}`);
  }
  const buf = fs.readFileSync(resolved);
  const minHeader = expectedMagic.length + 4 + AUTH_TAG_BYTES;
  if (buf.length < minHeader) {
    throw new Error("Archive is truncated or corrupted.");
  }

  const magic = buf.subarray(0, expectedMagic.length);
  if (!magic.equals(expectedMagic)) {
    throw new Error(
      `Invalid archive magic header (expected ${expectedMagic.toString("ascii")}).`,
    );
  }

  const metaLen = buf.readUInt32BE(expectedMagic.length);
  const metaStart = expectedMagic.length + 4;
  const metaEnd = metaStart + metaLen;
  if (metaLen === 0 || metaLen > 64 * 1024 || metaEnd + AUTH_TAG_BYTES > buf.length) {
    throw new Error("Archive metadata length is invalid or corrupted.");
  }

  const metaBuf = buf.subarray(metaStart, metaEnd);
  const aad = buf.subarray(0, metaEnd);
  const authTag = buf.subarray(metaEnd, metaEnd + AUTH_TAG_BYTES);
  const ciphertext = buf.subarray(metaEnd + AUTH_TAG_BYTES);

  let metadata: BackupMetadataHeader;
  try {
    metadata = JSON.parse(metaBuf.toString("utf8")) as BackupMetadataHeader;
  } catch {
    throw new Error("Archive metadata header is invalid JSON.");
  }

  if (metadata.version !== ARCHIVE_VERSION || metadata.kdf?.alg !== "scrypt") {
    throw new Error("Unsupported archive version or KDF.");
  }

  const salt = Buffer.from(metadata.salt, "base64");
  const iv = Buffer.from(metadata.iv, "base64");
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES) {
    throw new Error("Archive cryptographic parameters are corrupted.");
  }

  const key = deriveKey(passphrase, salt);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);

  let compressed: Buffer;
  try {
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("Decryption failed: wrong passphrase or tampered archive.");
  }

  let plaintext: Buffer;
  try {
    plaintext = zlib.gunzipSync(compressed);
  } catch {
    throw new Error("Archive decompression failed: payload is corrupted.");
  }

  const digest = crypto.createHash("sha256").update(plaintext).digest("hex");
  if (digest !== metadata.sha256) {
    throw new Error("Archive SHA-256 checksum mismatch.");
  }

  return { metadata, plaintext };
}

function runIntegrityCheck(sqlitePath: string): string {
  const checkDb = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  try {
    const result = checkDb.pragma("integrity_check", { simple: true });
    const text = typeof result === "string" ? result : String(result);
    if (text.toLowerCase() !== "ok") {
      throw new Error(`SQLite integrity_check failed: ${text}`);
    }
    return text;
  } finally {
    checkDb.close();
  }
}

/**
 * Creates a WAL-safe encrypted `.nbak` backup using better-sqlite3's native
 * online backup API. Never copies a live `-wal` file directly.
 * Master keys, auth secrets, and worker tokens are strictly excluded.
 */
export async function createEncryptedBackup(
  options: CreateBackupOptions,
): Promise<CreateBackupResult> {
  validatePassphrase(options.passphrase);
  const resolvedDb = path.resolve(options.dbPath);
  if (!fs.existsSync(resolvedDb)) {
    throw new Error(`SQLite database not found: ${resolvedDb}`);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-bak-"));
  const tempSnap = path.join(tempDir, "snapshot.db");
  const liveDb = new Database(resolvedDb, { readonly: true, fileMustExist: true });

  try {
    await liveDb.backup(tempSnap);
    const schemaVersionRow = liveDb.pragma("user_version", { simple: true });
    const schemaVersion = Number.isFinite(Number(schemaVersionRow)) ? Number(schemaVersionRow) : 0;

    runIntegrityCheck(tempSnap);
    const rawSnapshot = fs.readFileSync(tempSnap);
    const sha256 = crypto.createHash("sha256").update(rawSnapshot).digest("hex");

    const metadata: BackupMetadataHeader = {
      version: ARCHIVE_VERSION,
      kind: "db_backup",
      createdAt: new Date().toISOString(),
      schemaVersion,
      dbSizeBytes: rawSnapshot.length,
      sha256,
      kdf: {
        alg: "scrypt",
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
      },
      salt: crypto.randomBytes(SALT_BYTES).toString("base64"),
      iv: crypto.randomBytes(IV_BYTES).toString("base64"),
      custodyNote:
        "Contains encrypted SQLite snapshot only. NODEUS_MASTER_KEY, BETTER_AUTH_SECRET, and NODEUS_WORKER_TOKEN are never stored inside .nbak archives.",
    };

    assertNoForbiddenSecrets(JSON.stringify(metadata), rawSnapshot, options.excludeKeys ?? []);
    const sizeBytes = writeEnvelope(
      MAGIC_BACKUP,
      metadata,
      rawSnapshot,
      options.passphrase,
      options.outPath,
    );

    return {
      outPath: path.resolve(options.outPath),
      sizeBytes,
      sha256,
      schemaVersion,
      dbSizeBytes: rawSnapshot.length,
      createdAt: metadata.createdAt,
    };
  } finally {
    liveDb.close();
    secureUnlink(tempSnap);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
}

/**
 * Verifies an encrypted `.nbak` archive without touching the live database.
 * Decrypts to a temporary file, confirms GCM tag + SHA-256 + SQLite integrity_check,
 * then securely wipes and removes the temp file.
 */
export function verifyEncryptedBackup(options: {
  archivePath: string;
  passphrase: string;
}): VerifyBackupResult {
  validatePassphrase(options.passphrase);
  const { metadata, plaintext } = readAndDecryptEnvelope(
    options.archivePath,
    MAGIC_BACKUP,
    options.passphrase,
  );
  if (metadata.kind !== "db_backup") {
    throw new Error("Archive is not a Nodeus database backup (.nbak).");
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-verify-"));
  const tempSnap = path.join(tempDir, "verify.db");
  try {
    fs.writeFileSync(tempSnap, plaintext, { mode: 0o600 });
    const integrityCheck = runIntegrityCheck(tempSnap);
    return {
      ok: true,
      metadata,
      integrityCheck,
      sha256: metadata.sha256,
      db: plaintext,
    };
  } finally {
    secureUnlink(tempSnap);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
}

/**
 * Exports NODEUS_MASTER_KEY and BETTER_AUTH_SECRET into a separate `.escrow` encrypted envelope.
 * Store separately from `.nbak` database backups (dual-custody).
 */
export function exportKeyEscrow(options: ExportKeyEscrowOptions): CreateBackupResult {
  validatePassphrase(options.passphrase);
  const keyStr = (options.masterKey || "").trim();
  if (!keyStr || keyStr.length < 32) {
    throw new Error("NODEUS_MASTER_KEY is missing or invalid (expected 32-byte base64 key).");
  }
  const decoded = Buffer.from(keyStr, "base64");
  if (decoded.length !== KEY_BYTES) {
    throw new Error("NODEUS_MASTER_KEY must decode to exactly 32 bytes.");
  }

  const payload = Buffer.from(
    JSON.stringify({
      type: "nodeus_master_key_escrow",
      exportedAt: new Date().toISOString(),
      masterKey: keyStr,
      authSecret: options.authSecret?.trim() || undefined,
    }),
    "utf8",
  );
  const sha256 = crypto.createHash("sha256").update(payload).digest("hex");

  const metadata: BackupMetadataHeader = {
    version: ARCHIVE_VERSION,
    kind: "key_escrow",
    createdAt: new Date().toISOString(),
    schemaVersion: 0,
    dbSizeBytes: payload.length,
    sha256,
    kdf: {
      alg: "scrypt",
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    },
    salt: crypto.randomBytes(SALT_BYTES).toString("base64"),
    iv: crypto.randomBytes(IV_BYTES).toString("base64"),
    custodyNote:
      "SEPARATE CUSTODY: Stores encrypted NODEUS_MASTER_KEY and BETTER_AUTH_SECRET. Do NOT store alongside .nbak database backups.",
  };

  const sizeBytes = writeEnvelope(
    MAGIC_ESCROW,
    metadata,
    payload,
    options.passphrase,
    options.outPath,
  );

  return {
    outPath: path.resolve(options.outPath),
    sizeBytes,
    sha256,
    schemaVersion: 0,
    dbSizeBytes: payload.length,
    createdAt: metadata.createdAt,
  };
}

/**
 * Verifies and decrypts a `.escrow` envelope, returning the master key strictly
 * in memory for disaster recovery verification.
 */
export function verifyKeyEscrow(options: {
  escrowPath: string;
  passphrase: string;
}): VerifyKeyEscrowResult {
  validatePassphrase(options.passphrase);
  const { metadata, plaintext } = readAndDecryptEnvelope(
    options.escrowPath,
    MAGIC_ESCROW,
    options.passphrase,
  );
  if (metadata.kind !== "key_escrow") {
    throw new Error("Archive is not a Nodeus key escrow file (.escrow).");
  }
  const parsed = JSON.parse(plaintext.toString("utf8")) as {
    type?: string;
    masterKey?: string;
    authSecret?: string;
  };
  if (parsed.type !== "nodeus_master_key_escrow" || !parsed.masterKey) {
    throw new Error("Invalid key escrow payload.");
  }
  return {
    ok: true,
    masterKey: parsed.masterKey,
    authSecret: parsed.authSecret,
    metadata,
  };
}
