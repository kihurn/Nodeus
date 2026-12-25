import fs from "node:fs";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";

/**
 * Puts a database from a backup in place. The old one is kept next to it as `<name>.before-restore`,
 * together with its WAL files, so it can still be opened. Nodeus must be stopped.
 */
export function restoreDb(dbPath: string, bytes: Buffer): { keptAs: string | null } {
  const incoming = `${dbPath}.incoming`;
  fs.writeFileSync(incoming, bytes, { mode: 0o600 });
  const check = new Database(incoming, { readonly: true, fileMustExist: true });
  try {
    const result = String(check.pragma("integrity_check", { simple: true }));
    if (result.toLowerCase() !== "ok") throw new Error(`The backup database is damaged: ${result}`);
  } finally {
    check.close();
  }

  const kept = `${dbPath}.before-restore`;
  const hadDb = fs.existsSync(dbPath);
  for (const suffix of ["", "-wal", "-shm"]) {
    if (hadDb) fs.rmSync(kept + suffix, { force: true });
    if (fs.existsSync(dbPath + suffix)) fs.renameSync(dbPath + suffix, kept + suffix);
  }
  for (const suffix of ["-wal", "-shm"]) fs.rmSync(incoming + suffix, { force: true });
  fs.renameSync(incoming, dbPath);
  return { keptAs: hadDb ? kept : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(restoreDb(process.env.NODEUS_DB_PATH || "/app/data/nodeus.db", fs.readFileSync(0))));
}
