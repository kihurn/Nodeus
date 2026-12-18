import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response } from "express";
import { Cache } from "./src/cache.js";
import { trace } from "./src/model.js";
import { moveDevice } from "./src/netboxWrite.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.join(__dirname, "dashboard", "static");
const PORT = Number(process.env.PORT) || 3000;
const PASSWORD = process.env.IDEABASE_PASSWORD || "";
const SESSION_SECONDS = 8 * 3600;
const SUMMARY_KEYS = [
  "devices",
  "aps",
  "locations",
  "nodes",
  "links",
  "drift",
  "alerts",
  "rules",
  "changes",
  "sources",
] as const;

const cache = new Cache(process.env.NODEUS_STATE);
const sessions = new Map<string, number>();
let failures: number[] = [];

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function getToken(req: Request): string {
  return parseCookies(req.headers.cookie).nodeus || "";
}

function isLoggedIn(req: Request): boolean {
  const token = getToken(req);
  if (!token) return false;
  const expiry = sessions.get(token) ?? 0;
  return expiry > Date.now() / 1000;
}

function setSecurityHeaders(res: Response) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
}

const app = express();
app.set("trust proxy", 1);

app.use((_req, res, next) => {
  setSecurityHeaders(res);
  next();
});

app.use(express.json({ limit: "4kb" }));

app.use((err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
  if (err && typeof err === "object" && "type" in err && err.type === "entity.parse.failed") {
    res.status(400).json({ error: "bad JSON" });
    return;
  }
  next(err);
});

app.get("/api/state", (req, res) => {
  const view = cache.view;
  if (!view) {
    res.status(503).json({ error: "collecting first data" });
    return;
  }
  const summary: Record<string, unknown> = {};
  for (const k of SUMMARY_KEYS) summary[k] = view[k];
  res.json({
    ...summary,
    events: view.events
      .filter((e) => !String(e.message).startsWith("ifPhysAddress"))
      .slice(0, 8),
    logged_in: isLoggedIn(req),
    login_enabled: Boolean(PASSWORD),
    campus3d: null,
    now: Date.now() / 1000,
  });
});

app.get("/api/events", (_req, res) => {
  const view = cache.view;
  if (!view) {
    res.status(503).json({ error: "collecting first data" });
    return;
  }
  res.json(view.events);
});

app.get("/api/device/:id", (req, res) => {
  const view = cache.view;
  if (!view) {
    res.status(503).json({ error: "collecting first data" });
    return;
  }
  const idParam = req.params.id;
  if (!/^\d+$/.test(idParam)) {
    res.status(404).json({ error: "no such device" });
    return;
  }
  const found = view.detail[Number(idParam)];
  if (!found) {
    res.status(404).json({ error: "no such device" });
    return;
  }
  res.json(found);
});

app.get("/api/trace", (req, res) => {
  const view = cache.view;
  if (!view) {
    res.status(503).json({ error: "collecting first data" });
    return;
  }
  if (!isLoggedIn(req)) {
    res.status(401).json({ error: "Ideabase login needed" });
    return;
  }
  const q = typeof req.query.q === "string" ? req.query.q.slice(0, 64) : "";
  res.json(trace(view, q));
});

app.post("/api/login", (req, res) => {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    res.status(415).json({ error: "JSON only" });
    return;
  }
  if (!PASSWORD) {
    res.status(403).json({ error: "Login is off: set IDEABASE_PASSWORD in .env" });
    return;
  }
  const now = Date.now() / 1000;
  failures = failures.filter((t) => now - t < 60);
  if (failures.length >= 5) {
    res.status(429).json({ error: "Too many attempts. Wait a minute." });
    return;
  }
  const candidate = Buffer.from(String((req.body as { password?: unknown })?.password ?? ""));
  const expected = Buffer.from(PASSWORD);
  const match =
    candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  if (!match) {
    failures.push(now);
    res.status(401).json({ error: "Wrong password" });
    return;
  }

  for (const [t, expiry] of sessions) {
    if (expiry < now) sessions.delete(t);
  }
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, now + SESSION_SECONDS);

  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const sameSite = isHttps ? "SameSite=None; Secure" : "SameSite=Lax";
  res.setHeader(
    "Set-Cookie",
    `nodeus=${token}; HttpOnly; ${sameSite}; Path=/; Max-Age=${SESSION_SECONDS}`,
  );
  res.json({});
});

app.post("/api/logout", (req, res) => {
  sessions.delete(getToken(req));
  res.setHeader("Set-Cookie", "nodeus=; Max-Age=0; Path=/");
  res.json({});
});

app.post("/api/move", async (req, res) => {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    res.status(415).json({ error: "JSON only" });
    return;
  }
  if (!PASSWORD) {
    res.status(403).json({ error: "Login is off: set IDEABASE_PASSWORD in .env" });
    return;
  }
  if (!isLoggedIn(req)) {
    res.status(401).json({ error: "Ideabase login needed" });
    return;
  }
  try {
    const [code, error] = await moveDevice(cache.raw.netbox, req.body, cache.liveSources.netbox);
    if (code === 200) {
      const body = req.body as { device: number; expected: unknown; location: number };
      console.log(
        `moved NetBox device ${body.device}: location ${String(body.expected)} -> ${body.location}`,
      );
    }
    if (code === 200 || code === 409) {
      await cache.refreshNetBox();
    }
    res.status(code).json(error ? { error } : {});
  } catch (err) {
    const msg =
      err && typeof err === "object" && "status" in err
        ? `NetBox refused the change (HTTP ${(err as { status: number }).status})`
        : "NetBox is unreachable";
    res.status(502).json({ error: msg });
  }
});

app.use(express.static(STATIC_DIR));

app.get("/", (_req, res) => {
  res.sendFile(path.join(STATIC_DIR, "index.html"));
});

const refreshSeconds = Math.max(15, Number.parseInt(process.env.NODEUS_REFRESH || "60", 10) || 60);
cache.start(refreshSeconds);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Nodeus dashboard listening on http://0.0.0.0:${PORT}`);
});
