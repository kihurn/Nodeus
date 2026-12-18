import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response } from "express";
import { Cache } from "./src/cache.js";
import { trace } from "./src/model.js";
import { moveDevice } from "./src/netboxWrite.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_CLIENT = path.join(__dirname, "dist", "client");
const CAMPUS_DIR = path.resolve(
  process.env.NODEUS_CAMPUS_DIR || path.join(__dirname, "dashboard", "campus-map"),
);
const CAMPUS_PARTS = new Set(["campus", "3d"]);
const CAMPUS_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};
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

function campusAvailable(): boolean {
  return fs.existsSync(path.join(CAMPUS_DIR, "campus", "campus.json"));
}

function resolveCampusAsset(reqPath: string): string | null {
  const parts = reqPath.replace(/^\/+/, "").split("/");
  if (!parts[0] || !CAMPUS_PARTS.has(parts[0])) return null;
  if (parts[parts.length - 1] === "") parts[parts.length - 1] = "index.html";
  const base = fs.realpathSync(path.join(CAMPUS_DIR, parts[0]));
  let candidate = path.resolve(CAMPUS_DIR, ...parts);
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "index.html");
  }
  if (!candidate.startsWith(base + path.sep) || !fs.existsSync(candidate)) return null;
  const full = fs.realpathSync(candidate);
  const ext = path.extname(full);
  const vendorBase = path.join(CAMPUS_DIR, "campus", "vendor");
  const isVendoredJs =
    ext === ".js" &&
    fs.existsSync(vendorBase) &&
    full.startsWith(fs.realpathSync(vendorBase) + path.sep);
  if (
    full.startsWith(base + path.sep) &&
    (ext in CAMPUS_TYPES || isVendoredJs) &&
    fs.statSync(full).isFile()
  ) {
    return full;
  }
  return null;
}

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

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);

  if (campusAvailable()) {
    console.log(`[campus-map] serving 3D assets from ${CAMPUS_DIR}`);
  } else {
    console.warn(`[campus-map] directory missing or incomplete at ${CAMPUS_DIR}`);
  }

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
      campus3d: campusAvailable() ? "/campus-map" : null,
      sample: !cache.liveSources.librenms && !cache.liveSources.netbox,
      now: Date.now() / 1000,
    });
  });

  app.use("/campus-map", (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.status(405).json({ error: "method not allowed" });
      return;
    }
    if (!campusAvailable()) {
      console.warn(`[campus-map] 404 ${req.method} ${req.originalUrl} (CAMPUS_DIR unavailable: ${CAMPUS_DIR})`);
      res.status(404).json({ error: "3D campus map not found" });
      return;
    }
    const subPath = req.path;
    if (subPath === "/" || subPath === "") {
      res.redirect(302, "/campus-map/campus/index.html");
      return;
    }
    if (subPath === "/campus" || subPath === "/3d") {
      res.redirect(302, `/campus-map${subPath}/index.html`);
      return;
    }
    const found = resolveCampusAsset(subPath);
    if (found) {
      const ext = path.extname(found);
      res.type(CAMPUS_TYPES[ext] || "text/javascript; charset=utf-8");
      res.sendFile(found);
      return;
    }
    if (subPath === "/campus/app-floors.json") {
      res.json({ buildings: {} });
      return;
    }
    console.warn(`[campus-map] 404 ${req.method} ${req.originalUrl} (subPath=${subPath}, dir=${CAMPUS_DIR})`);
    res.status(404).json({ error: "not found" });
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
      const [code, error] = await moveDevice(
        cache.raw.netbox,
        req.body,
        cache.liveSources.netbox,
      );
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

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_CLIENT));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(DIST_CLIENT, "index.html"));
    });
  }

  const refreshSeconds = Math.max(
    15,
    Number.parseInt(process.env.NODEUS_REFRESH || "60", 10) || 60,
  );
  cache.start(refreshSeconds);

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Nodeus NOC listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
