import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";

it("serves floor plans to signed-in users only", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-server-test-"));
  const port = 20_000 + crypto.randomInt(20_000);
  const base = `http://127.0.0.1:${port}`;
  const secret = () => crypto.randomBytes(32).toString("base64");
  const server = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOST: "127.0.0.1",
      NODEUS_DB_PATH: path.join(dir, "t.db"),
      BETTER_AUTH_SECRET: secret(),
      BETTER_AUTH_URL: base,
      NODEUS_MASTER_KEY: secret(),
      NODEUS_CAMPUS_DIR: "",
    },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 60; i++) {
      if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const map = `${base}/campus-map/3d/rooms-1.json?sandbox=1`;
    assert.equal((await fetch(map)).status, 401);

    const json = { "content-type": "application/json", origin: base };
    const account = { name: "T", email: "t@example.test", password: crypto.randomUUID() };
    const post = (url: string) =>
      fetch(base + url, { method: "POST", headers: json, body: JSON.stringify(account) });
    assert.equal((await post("/api/setup/bootstrap")).status, 201);
    assert.equal((await post("/api/setup/bootstrap")).status, 403);
    const signIn = await post("/api/auth/sign-in/email");
    const cookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    assert.equal((await fetch(map, { headers: { cookie } })).status, 200);
  } finally {
    const closed = new Promise((r) => server.once("exit", r));
    server.kill();
    await closed;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
