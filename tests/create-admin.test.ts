import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";

it("creates an administrator from the host, and can set a new password later", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-admin-test-"));
  process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
  process.env.BETTER_AUTH_SECRET = crypto.randomBytes(32).toString("base64");
  const { createAdmin } = await import("../server/ops/create-admin.ts");
  const { auth } = await import("../server/auth.ts");
  const { db } = await import("../server/db.ts");
  try {
    const email = "boss@example.test";
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    const signIn = (password: string) => auth.api.signInEmail({ body: { email, password } });

    await assert.rejects(createAdmin({ email, name: "", password: "short" }), /12 characters/);
    assert.equal(await createAdmin({ email, name: "Boss", password: first }), "created");
    await signIn(first);
    db.prepare(`UPDATE "user" SET role = 'viewer'`).run();

    assert.equal(await createAdmin({ email: "BOSS@example.test", name: "", password: second }), "updated");
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM "session"`).get() as { n: number }).n, 0);
    assert.equal((db.prepare(`SELECT role FROM "user"`).get() as { role: string }).role, "admin");
    await assert.rejects(signIn(first));
    await signIn(second);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
