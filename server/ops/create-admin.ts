import readline from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { auth, ensureAuthSchema } from "../auth.js";
import { db } from "../db.js";
import { recordAuditEvent } from "../security-audit.js";

/**
 * Host-only: makes an administrator, or gives an existing account a new password and the admin role.
 * Whoever can run this already controls the server. MFA is left alone; see reset-mfa.ts.
 */
export async function createAdmin(input: {
  name: string;
  email: string;
  password: string;
}): Promise<"created" | "updated"> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  if (input.password.length < 12) throw new Error("Password must be at least 12 characters.");

  await ensureAuthSchema();
  const existing = db.prepare(`SELECT id FROM "user" WHERE lower(email) = ?`).get(email) as
    | { id: string }
    | undefined;

  let userId: string;
  if (existing) {
    userId = existing.id;
    const { internalAdapter, password } = await auth.$context;
    const hash = await password.hash(input.password);
    if (await internalAdapter.findCredentialAccount(userId)) {
      await internalAdapter.updatePassword(userId, hash);
    } else {
      await internalAdapter.linkAccount({
        userId,
        providerId: "credential",
        accountId: userId,
        password: hash,
      });
    }
    db.prepare(`UPDATE "user" SET role = 'admin', banned = 0 WHERE id = ?`).run(userId);
    db.prepare(`DELETE FROM "session" WHERE userId = ?`).run(userId);
  } else {
    const created = await auth.api.createUser({
      body: {
        email,
        password: input.password,
        name: input.name.trim() || email.split("@")[0],
        role: "admin",
      },
    });
    userId = created.user.id;
  }

  recordAuditEvent({
    actorEmail: "local-cli-operator",
    action: existing ? "admin_password_set_cli" : "admin_created_cli",
    target: email,
    ipAddress: "local-host",
    outcome: "success",
    metadata: { targetUserId: userId },
  });
  return existing ? "updated" : "created";
}

async function ask(question: string, hidden = false): Promise<string> {
  // Hidden: readline's own output is dropped so the password is never shown, so print the question here
  if (hidden) process.stdout.write(question);
  const output = hidden ? new Writable({ write: (_c, _e, done) => done() }) : process.stdout;
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  rl.once("SIGINT", () => process.exit(130));
  const answer = await rl.question(question);
  rl.close();
  if (hidden) process.stdout.write("\n");
  return answer;
}

async function main(): Promise<void> {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal; it asks for the password.");
  const email = await ask("Email: ");
  const name = await ask("Name: ");
  const password = await ask("Password (12 or more characters, not shown): ", true);
  if ((await ask("Same password again: ", true)) !== password) {
    throw new Error("The two passwords are different.");
  }
  const result = await createAdmin({ email, name, password });
  console.log(
    result === "created"
      ? "Administrator created. You can sign in now."
      : "Password changed and other sessions signed out. You can sign in now.",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    () => process.exit(0),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
