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

/** Just enough of an authenticator for the server to accept a passkey. */
function softPasskey(origin: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const id = crypto.randomBytes(16);
  const sha = (v: crypto.BinaryLike) => crypto.createHash("sha256").update(v).digest();
  const url = (v: Buffer) => v.toString("base64url");
  const bytes = (v: Buffer) => Buffer.concat([Buffer.from(v.length < 24 ? [0x40 + v.length] : [0x58, v.length]), v]);
  const str = (v: string) => Buffer.concat([Buffer.from([0x60 + v.length]), Buffer.from(v)]);
  const head = (flags: number) =>
    Buffer.concat([sha(new URL(origin).hostname), Buffer.from([flags, 0, 0, 0, 0])]);
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin }));
  const answer = (response: object) => ({ id: url(id), rawId: url(id), type: "public-key", clientExtensionResults: {}, response });
  return {
    register(challenge: string) {
      const key = Buffer.concat([
        Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
        bytes(Buffer.from(jwk.x!, "base64url")),
        Buffer.from([0x22]),
        bytes(Buffer.from(jwk.y!, "base64url")),
      ]);
      const data = Buffer.concat([head(0x45), Buffer.alloc(16), Buffer.from([0, id.length]), id, key]);
      const attestation = Buffer.concat([
        Buffer.from([0xa3]), str("fmt"), str("none"), str("attStmt"), Buffer.from([0xa0]), str("authData"), bytes(data),
      ]);
      return answer({ clientDataJSON: url(client("webauthn.create", challenge)), attestationObject: url(attestation) });
    },
    signIn(challenge: string) {
      const data = head(0x05);
      const json = client("webauthn.get", challenge);
      return answer({
        clientDataJSON: url(json),
        authenticatorData: url(data),
        signature: url(crypto.sign("sha256", Buffer.concat([data, sha(json)]), privateKey)),
      });
    },
  };
}

function totp(uri: string): string {
  let bits = "";
  for (const c of new URL(uri).searchParams.get("secret")!) {
    bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = crypto.createHmac("sha1", key).update(counter).digest();
  const n = mac.readUInt32BE(mac[19] & 15) & 0x7fffffff;
  return String(n % 1_000_000).padStart(6, "0");
}

it("asks for a used second factor before account changes, and records them itself", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-auth-test-"));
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
      PASSKEY_RP_ID: "127.0.0.1",
      NODEUS_MASTER_KEY: secret(),
    },
    stdio: "ignore",
  });
  /** A browser: keeps its own cookies. */
  const browser = () => {
    const jar = new Map<string, string>();
    return async (url: string, body?: object, method = body ? "POST" : "GET") => {
      const res = await fetch(base + url, {
        method,
        headers: {
          "content-type": "application/json",
          origin: base,
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
        },
        body: body && JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(";");
        const at = pair.indexOf("=");
        jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return { status: res.status, body: (await res.json().catch(() => null)) as any };
    };
  };
  try {
    for (let i = 0; i < 60; i++) {
      if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const password = crypto.randomUUID();
    const admin = browser();
    await admin("/api/setup/bootstrap", { name: "A", email: "a@example.test", password });
    const signIn = (who: ReturnType<typeof browser>, email: string) =>
      who("/api/auth/sign-in/email", { email, password });
    await signIn(admin, "a@example.test");
    const user = (email: string, role: string) => ({ name: "U", email, password, role });

    // Not enrolled yet: may look and may enrol, may not change accounts
    assert.equal((await admin("/api/auth/admin/list-users")).status, 200);
    assert.equal((await admin("/api/auth/admin/create-user", user("x@example.test", "admin"))).status, 403);
    const enabled = await admin("/api/auth/two-factor/enable", { password });
    assert.equal(enabled.status, 200);
    assert.equal((await admin("/api/auth/two-factor/verify-totp", { code: totp(enabled.body.totpURI) })).status, 200);
    assert.equal((await admin("/api/auth/admin/create-user", user("b@example.test", "admin"))).status, 200);
    assert.equal((await admin("/api/security/audit-event", { action: "user_role_changed" })).status, 404);
    const actions = (await admin("/api/security/audit?limit=50")).body.items.map(
      (i: any) => `${i.action} ${i.target}`,
    );
    assert.ok(actions.includes("totp_enabled a@example.test"), actions.join());
    assert.ok(actions.includes("user_created b@example.test"), actions.join());

    // Register a passkey, then sign in with the password only: the passkey was not used
    const key = softPasskey(base);
    const first = browser();
    await signIn(first, "b@example.test");
    const options = await first("/api/auth/passkey/generate-register-options");
    const added = await first("/api/auth/passkey/verify-registration", { response: key.register(options.body.challenge) });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    const save = (who: ReturnType<typeof browser>) => who("/api/settings/ai", {}, "PUT");
    assert.equal((await save(first)).status, 200);

    const passwordOnly = browser();
    await signIn(passwordOnly, "b@example.test");
    assert.equal((await save(passwordOnly)).status, 403);
    assert.equal((await passwordOnly("/api/auth/admin/create-user", user("y@example.test", "admin"))).status, 403);
    assert.equal((await passwordOnly("/api/auth/two-factor/enable", { password })).status, 403);
    assert.equal((await passwordOnly("/api/auth/passkey/generate-register-options")).status, 403);

    const withKey = browser();
    const ask = await withKey("/api/auth/passkey/generate-authenticate-options");
    const used = await withKey("/api/auth/passkey/verify-authentication", { response: key.signIn(ask.body.challenge) });
    assert.equal(used.status, 200, JSON.stringify(used.body));
    assert.equal((await save(withKey)).status, 200);
    assert.equal((await withKey("/api/auth/admin/create-user", user("z@example.test", "viewer"))).status, 200);

    // Groups: an engineer changes them, a viewer may not
    assert.equal((await withKey("/api/managed/groups", { name: "Labs", deviceIds: [] })).status, 200);
    assert.equal((await withKey("/api/managed/groups", { name: "labs", deviceIds: [] })).status, 400);
    const [labs] = (await withKey("/api/managed/devices")).body.groups;
    assert.equal(labs.name, "Labs");
    const viewer = browser();
    await signIn(viewer, "z@example.test");
    assert.equal((await viewer("/api/managed/groups/move", { moves: [{ group: "Mine", deviceIds: [] }] })).status, 403);
    assert.equal((await viewer(`/api/managed/groups/${labs.id}`, undefined, "DELETE")).status, 403);
    assert.equal((await withKey(`/api/managed/groups/${labs.id}`, { name: "Labs 2" }, "PATCH")).status, 200);
    assert.equal((await withKey(`/api/managed/groups/${labs.id}`, undefined, "DELETE")).status, 200);
    assert.equal((await withKey(`/api/managed/groups/${labs.id}`, undefined, "DELETE")).status, 404);
  } finally {
    const closed = new Promise((r) => server.once("exit", r));
    server.kill();
    await closed;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
