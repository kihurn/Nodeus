import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import express from "express";
import { diagnoseWithAi, getActiveAiConcurrency, getPresidioConfigFromResolved, getPublicAiConfig, resolveAiConfig, saveAiSettings, testAiConnection, } from "./server/ai-gateway.js";
import { auth, AUTH_BASE_URL, ensureAuthSchema, getTotalUserCount, getUserPasskeyCount, TRUSTED_PROXY_IP_HEADER, } from "./server/auth.js";
import { isVaultPersistent } from "./server/crypto-vault.js";
import { db } from "./server/db.js";
import { getServerDataMode, getSiteProfile } from "./server/discovery/db.js";
import { registerDiscoveryRoutes } from "./server/discovery/routes.js";
import { WorkerProxyScanTransport } from "./server/worker/worker-transport.js";
import { createRateLimiter, noStoreApiHeaders } from "./server/hardening.js";
import { scrubForAi } from "./server/scrubber/pipeline.js";
import { checkPresidioHealth, ScrubberError } from "./server/scrubber/presidio-client.js";
import { listAuditEvents, recordAuditEvent } from "./server/security-audit.js";
import { buildReadOnlyCommand, READ_ONLY_ACTION_CATALOG, } from "./server/ssh-guard.js";
import { normalizeRole, roleRequiresMfa, } from "./src/shared/auth-roles.js";
import { Cache } from "./src/cache.js";
import { trace } from "./src/model.js";
import { moveDevice } from "./src/netboxWrite.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_CLIENT = path.join(__dirname, "dist", "client");
const CAMPUS_DIR = path.resolve(process.env.NODEUS_CAMPUS_DIR || path.join(__dirname, "dashboard", "campus-map"));
const CAMPUS_PARTS = new Set(["campus", "3d"]);
const CAMPUS_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
};
const PORT = Number(process.env.PORT) || 3000;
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
];
const ALLOWED_AUDIT_CLIENT_ACTIONS = new Set([
    "totp_enabled",
    "totp_disabled",
    "backup_codes_regenerated",
    "passkey_added",
    "passkey_deleted",
    "passkey_renamed",
    "user_created",
    "user_role_changed",
    "user_banned",
    "user_unbanned",
    "sign_out",
]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cache = new Cache(process.env.NODEUS_STATE);
let bootstrapInFlight = false;
function getClientIp(req) {
    if (TRUSTED_PROXY_IP_HEADER) {
        const headerVal = req.headers[TRUSTED_PROXY_IP_HEADER];
        if (typeof headerVal === "string" && headerVal.trim()) {
            return headerVal.split(",")[0].trim().slice(0, 64);
        }
        if (Array.isArray(headerVal) && headerVal[0]) {
            return headerVal[0].split(",")[0].trim().slice(0, 64);
        }
    }
    return (req.socket.remoteAddress || "").slice(0, 64);
}
function campusAvailable() {
    return fs.existsSync(path.join(CAMPUS_DIR, "campus", "campus.json"));
}
function resolveCampusAsset(reqPath) {
    const parts = reqPath.replace(/^\/+/, "").split("/");
    if (!parts[0] || !CAMPUS_PARTS.has(parts[0]))
        return null;
    if (parts[parts.length - 1] === "")
        parts[parts.length - 1] = "index.html";
    const base = fs.realpathSync(path.join(CAMPUS_DIR, parts[0]));
    let candidate = path.resolve(CAMPUS_DIR, ...parts);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        candidate = path.join(candidate, "index.html");
    }
    if (!candidate.startsWith(base + path.sep) || !fs.existsSync(candidate))
        return null;
    const full = fs.realpathSync(candidate);
    const ext = path.extname(full);
    const vendorBase = path.join(CAMPUS_DIR, "campus", "vendor");
    const isVendoredJs = ext === ".js" &&
        fs.existsSync(vendorBase) &&
        full.startsWith(fs.realpathSync(vendorBase) + path.sep);
    if (full.startsWith(base + path.sep) &&
        (ext in CAMPUS_TYPES || isVendoredJs) &&
        fs.statSync(full).isFile()) {
        return full;
    }
    return null;
}
function setSecurityHeaders(res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "frame-src 'self'",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "form-action 'self'",
    ].join("; "));
}
async function resolveSession(req) {
    try {
        const result = await auth.api.getSession({
            headers: fromNodeHeaders(req.headers),
        });
        if (!result || !result.user || !result.session)
            return null;
        const rawUser = result.user;
        if (rawUser.banned)
            return null;
        const role = normalizeRole(rawUser.role);
        const twoFactorEnabled = Boolean(rawUser.twoFactorEnabled);
        const passkeyCount = getUserPasskeyCount(rawUser.id);
        const mfaRequired = roleRequiresMfa(role);
        const mfaEnrolled = twoFactorEnabled || passkeyCount > 0;
        return {
            user: {
                id: rawUser.id,
                name: rawUser.name,
                email: rawUser.email,
                image: rawUser.image ?? null,
                role,
                twoFactorEnabled,
                passkeyCount,
                mfaRequired,
                mfaEnrolled,
                banned: Boolean(rawUser.banned),
            },
            session: {
                id: result.session.id,
                expiresAt: result.session.expiresAt,
                ipAddress: result.session.ipAddress ?? null,
                userAgent: result.session.userAgent ?? null,
            },
        };
    }
    catch {
        return null;
    }
}
async function requireAuth(req, res, next) {
    const resolved = await resolveSession(req);
    if (!resolved) {
        res.status(401).json({ error: "unauthorized" });
        return;
    }
    req.nodeusUser = resolved.user;
    req.nodeusSession = resolved.session;
    next();
}
function requireRole(allowed) {
    return (req, res, next) => {
        const user = req.nodeusUser;
        if (!user) {
            res.status(401).json({ error: "unauthorized" });
            return;
        }
        if (!allowed.includes(user.role)) {
            recordAuditEvent({
                actorUserId: user.id,
                actorEmail: user.email,
                action: "access_denied_role",
                target: req.path,
                ipAddress: getClientIp(req),
                outcome: "denied",
                metadata: { role: user.role, required: allowed },
            });
            res.status(403).json({ error: "forbidden" });
            return;
        }
        next();
    };
}
function requireMfaForMutations(req, res, next) {
    const user = req.nodeusUser;
    if (!user) {
        res.status(401).json({ error: "unauthorized" });
        return;
    }
    if (user.mfaRequired && !user.mfaEnrolled) {
        recordAuditEvent({
            actorUserId: user.id,
            actorEmail: user.email,
            action: "access_denied_mfa_required",
            target: req.path,
            ipAddress: getClientIp(req),
            outcome: "denied",
            metadata: { role: user.role },
        });
        res.status(403).json({
            error: "mfa_required",
            message: "Enable TOTP or register a passkey before performing this action.",
        });
        return;
    }
    next();
}
async function startServer() {
    await ensureAuthSchema();
    const app = express();
    app.set("trust proxy", 1);
    if (campusAvailable()) {
        console.log(`[campus-map] serving 3D assets from ${CAMPUS_DIR}`);
    }
    else {
        console.warn(`[campus-map] directory missing or incomplete at ${CAMPUS_DIR}`);
    }
    app.use((req, res, next) => {
        setSecurityHeaders(res);
        const origin = req.headers.origin;
        if (origin && origin === AUTH_BASE_URL) {
            res.setHeader("Access-Control-Allow-Origin", AUTH_BASE_URL);
            res.setHeader("Access-Control-Allow-Credentials", "true");
            res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
            res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-Nodeus-Sandbox");
            res.setHeader("Vary", "Origin");
        }
        if (req.method === "OPTIONS") {
            res.status(204).end();
            return;
        }
        if (!TRUSTED_PROXY_IP_HEADER) {
            req.headers["x-client-ip"] = req.socket.remoteAddress ?? "";
        }
        next();
    });
    // Mount Better Auth handler BEFORE express.json() so it reads the raw body stream.
    // Express v5 wildcard syntax uses *splat (not * or {*splat}).
    app.all("/api/auth/*splat", (req, res) => {
        return toNodeHandler(auth)(req, res);
    });
    app.use("/api", noStoreApiHeaders);
    const aiRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20, label: "ai" });
    const scrubberRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30, label: "scrubber" });
    const settingsRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30, label: "settings" });
    app.use("/api/ai", aiRateLimiter);
    app.use("/api/scrubber", scrubberRateLimiter);
    app.use("/api/settings", settingsRateLimiter);
    app.use(express.json({ limit: "256kb" }));
    const workerUrl = (process.env.NODEUS_WORKER_URL || "").trim();
    const workerToken = (process.env.NODEUS_WORKER_TOKEN || "").trim();
    const liveTransport = workerUrl && workerToken
        ? new WorkerProxyScanTransport({ baseUrl: workerUrl, token: workerToken })
        : undefined;
    registerDiscoveryRoutes(app, {
        requireAuth,
        requireRole,
        requireMfaForMutations,
        getClientIp,
        liveTransport,
    });
    app.use((err, _req, res, next) => {
        if (err && typeof err === "object" && "type" in err && err.type === "entity.parse.failed") {
            res.status(400).json({ error: "bad JSON" });
            return;
        }
        if (err && typeof err === "object" && "type" in err && err.type === "entity.too.large") {
            res.status(413).json({ error: "payload_too_large" });
            return;
        }
        next(err);
    });
    // Minimal unauthenticated liveness check (zero secrets, versions, or topology leaked)
    app.get("/api/health", (_req, res) => {
        let dbOk = false;
        try {
            db.prepare("SELECT 1").get();
            dbOk = true;
        }
        catch {
            dbOk = false;
        }
        const aiCfg = resolveAiConfig();
        res.status(dbOk ? 200 : 503).json({
            status: dbOk ? "ok" : "error",
            db: dbOk ? "ok" : "error",
            aiMode: aiCfg.mode,
        });
    });
    // Authenticated readiness check for operators and admins
    app.get("/api/ready", requireAuth, requireRole(["operator", "admin"]), async (_req, res) => {
        let walMode = "unknown";
        try {
            const row = db.pragma("journal_mode", { simple: true });
            walMode = typeof row === "string" ? row : String(row ?? "unknown");
        }
        catch {
            walMode = "error";
        }
        const cfg = resolveAiConfig();
        const presidio = await checkPresidioHealth(getPresidioConfigFromResolved(cfg));
        res.json({
            dbWalMode: walMode,
            vaultPersistent: isVaultPersistent(),
            aiGatewayConfigured: cfg.mode !== "disabled" && Boolean(cfg.baseUrl && cfg.model),
            aiMode: cfg.mode,
            aiActiveConcurrency: getActiveAiConcurrency(),
            aiMaxConcurrency: cfg.maxConcurrency,
            presidio,
        });
    });
    // Public first-run setup endpoints (permanently lock after the first admin exists)
    app.get("/api/setup/status", (_req, res) => {
        res.json({ needsBootstrap: getTotalUserCount() === 0 });
    });
    app.post("/api/setup/bootstrap", async (req, res) => {
        if (getTotalUserCount() > 0) {
            res.status(403).json({ error: "setup_locked" });
            return;
        }
        if (bootstrapInFlight) {
            res.status(409).json({ error: "setup_in_progress" });
            return;
        }
        const body = (req.body ?? {});
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!name || name.length > 120) {
            res.status(400).json({ error: "Please enter a valid display name." });
            return;
        }
        if (!EMAIL_RE.test(email) || email.length > 180) {
            res.status(400).json({ error: "Please enter a valid email address." });
            return;
        }
        if (password.length < 12) {
            res.status(400).json({ error: "Password must be at least 12 characters." });
            return;
        }
        bootstrapInFlight = true;
        try {
            if (getTotalUserCount() > 0) {
                res.status(403).json({ error: "setup_locked" });
                return;
            }
            const created = await auth.api.createUser({
                body: {
                    email,
                    password,
                    name,
                    role: "admin",
                },
            });
            recordAuditEvent({
                actorUserId: created.user?.id ?? null,
                actorEmail: email,
                action: "bootstrap_admin_created",
                target: email,
                ipAddress: getClientIp(req),
                outcome: "success",
                metadata: { role: "admin" },
            });
            res.status(201).json({ ok: true });
        }
        catch (err) {
            console.error("[setup] bootstrap admin creation failed:", err);
            recordAuditEvent({
                actorEmail: email,
                action: "bootstrap_admin_created",
                target: email,
                ipAddress: getClientIp(req),
                outcome: "failure",
            });
            res.status(400).json({
                error: "Could not create initial administrator account. Check server logs.",
            });
        }
        finally {
            bootstrapInFlight = false;
        }
    });
    // Authenticated security inspection & management endpoints
    app.get("/api/security/status", requireAuth, (req, res) => {
        const user = req.nodeusUser;
        res.json({
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                image: user.image ?? null,
            },
            role: user.role,
            twoFactorEnabled: user.twoFactorEnabled,
            passkeyCount: user.passkeyCount,
            mfaRequired: user.mfaRequired,
            mfaEnrolled: user.mfaEnrolled,
        });
    });
    app.get("/api/security/audit", requireAuth, requireRole(["admin"]), (req, res) => {
        const limit = Number.parseInt(String(req.query.limit ?? "50"), 10);
        const offset = Number.parseInt(String(req.query.offset ?? "0"), 10);
        res.json(listAuditEvents(Number.isFinite(limit) ? limit : 50, Number.isFinite(offset) ? offset : 0));
    });
    app.get("/api/security/sessions", requireAuth, (req, res) => {
        const user = req.nodeusUser;
        const currentSessionId = req.nodeusSession.id;
        const scopeAll = req.query.scope === "all";
        if (scopeAll && user.role !== "admin") {
            res.status(403).json({ error: "forbidden" });
            return;
        }
        try {
            const rows = scopeAll
                ? db
                    .prepare(`SELECT s.id, s.userId, u.email AS userEmail, u.name AS userName,
                      s.ipAddress, s.userAgent, s.createdAt, s.expiresAt
               FROM "session" s
               LEFT JOIN "user" u ON u.id = s.userId
               ORDER BY s.createdAt DESC
               LIMIT 200`)
                    .all()
                : db
                    .prepare(`SELECT s.id, s.userId, u.email AS userEmail, u.name AS userName,
                      s.ipAddress, s.userAgent, s.createdAt, s.expiresAt
               FROM "session" s
               LEFT JOIN "user" u ON u.id = s.userId
               WHERE s.userId = ?
               ORDER BY s.createdAt DESC
               LIMIT 100`)
                    .all(user.id);
            // Explicitly never expose raw session token values to the client.
            res.json({
                sessions: rows.map((row) => ({
                    id: String(row.id ?? ""),
                    userId: String(row.userId ?? ""),
                    userEmail: row.userEmail ? String(row.userEmail) : null,
                    userName: row.userName ? String(row.userName) : null,
                    ipAddress: row.ipAddress ? String(row.ipAddress) : null,
                    userAgent: row.userAgent ? String(row.userAgent) : null,
                    createdAt: row.createdAt ? String(row.createdAt) : null,
                    expiresAt: row.expiresAt ? String(row.expiresAt) : null,
                    isCurrent: String(row.id ?? "") === currentSessionId,
                })),
            });
        }
        catch (err) {
            console.error("[security] failed to list sessions:", err);
            res.status(500).json({ error: "Could not load active sessions." });
        }
    });
    app.post("/api/security/sessions/revoke", requireAuth, (req, res) => {
        const user = req.nodeusUser;
        const sessionId = typeof req.body?.sessionId === "string"
            ? req.body.sessionId.trim()
            : "";
        if (!sessionId || sessionId.length > 128) {
            res.status(400).json({ error: "Invalid session ID." });
            return;
        }
        try {
            const target = db
                .prepare(`SELECT id, userId FROM "session" WHERE id = ?`)
                .get(sessionId);
            if (!target) {
                res.status(404).json({ error: "Session not found." });
                return;
            }
            if (target.userId !== user.id && user.role !== "admin") {
                recordAuditEvent({
                    actorUserId: user.id,
                    actorEmail: user.email,
                    action: "session_revoke_denied",
                    target: sessionId,
                    ipAddress: getClientIp(req),
                    outcome: "denied",
                });
                res.status(403).json({ error: "forbidden" });
                return;
            }
            db.prepare(`DELETE FROM "session" WHERE id = ?`).run(sessionId);
            recordAuditEvent({
                actorUserId: user.id,
                actorEmail: user.email,
                action: "session_revoked",
                target: sessionId,
                ipAddress: getClientIp(req),
                outcome: "success",
                metadata: { targetUserId: target.userId },
            });
            res.json({ ok: true });
        }
        catch (err) {
            console.error("[security] failed to revoke session:", err);
            res.status(500).json({ error: "Could not revoke session." });
        }
    });
    app.post("/api/security/audit-event", requireAuth, (req, res) => {
        const user = req.nodeusUser;
        const body = (req.body ?? {});
        const action = typeof body.action === "string" ? body.action.trim() : "";
        if (!ALLOWED_AUDIT_CLIENT_ACTIONS.has(action)) {
            res.status(400).json({ error: "Unsupported audit action." });
            return;
        }
        const outcome = body.outcome === "failure" || body.outcome === "denied" ? body.outcome : "success";
        const target = typeof body.target === "string" ? body.target.slice(0, 160) : null;
        const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
            ? body.metadata
            : undefined;
        recordAuditEvent({
            actorUserId: user.id,
            actorEmail: user.email,
            action,
            target,
            ipAddress: getClientIp(req),
            outcome,
            metadata,
        });
        res.json({ ok: true });
    });
    // AI Gateway & Privacy Airlock settings (Admin only; secrets write-only & encrypted)
    app.get("/api/settings/ai", requireAuth, requireRole(["admin"]), async (_req, res) => {
        const cfg = resolveAiConfig();
        const presidio = await checkPresidioHealth(getPresidioConfigFromResolved(cfg));
        res.json({
            config: getPublicAiConfig(),
            vaultPersistent: isVaultPersistent(),
            presidioHealth: presidio,
        });
    });
    app.put("/api/settings/ai", requireAuth, requireRole(["admin"]), requireMfaForMutations, (req, res) => {
        const user = req.nodeusUser;
        try {
            const body = (req.body ?? {});
            saveAiSettings(body, user.email);
            recordAuditEvent({
                actorUserId: user.id,
                actorEmail: user.email,
                action: "ai_settings_updated",
                target: "ai_gateway_config",
                ipAddress: getClientIp(req),
                outcome: "success",
                metadata: {
                    mode: body.mode ?? "unchanged",
                    apiKeyUpdated: Boolean(body.apiKey && body.apiKey.trim()),
                    apiKeyCleared: Boolean(body.clearApiKey),
                    headersUpdated: Boolean(body.extraHeadersJson && body.extraHeadersJson.trim()),
                    headersCleared: Boolean(body.clearExtraHeaders),
                },
            });
            res.json({ ok: true, config: getPublicAiConfig() });
        }
        catch (err) {
            res.status(400).json({
                error: err instanceof Error ? err.message : "Invalid AI settings payload.",
            });
        }
    });
    app.post("/api/ai/test", requireAuth, requireRole(["admin"]), requireMfaForMutations, async (req, res) => {
        const body = (req.body ?? {});
        const overrideBaseUrl = typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : undefined;
        const result = await testAiConnection({ overrideBaseUrl });
        res.json(result);
    });
    // Scrubber Lab dry-run preview (Admin only; never calls AI gateway, never persists raw input)
    app.post("/api/scrubber/preview", requireAuth, requireRole(["admin"]), async (req, res) => {
        const user = req.nodeusUser;
        const body = (req.body ?? {});
        const configText = typeof body.configText === "string" ? body.configText.slice(0, 120_000) : "";
        const freeText = typeof body.freeText === "string" ? body.freeText.slice(0, 32_000) : "";
        const ipMode = body.ipMode === "prefix_preserving" ? "prefix_preserving" : "token";
        const knownHostnames = Array.isArray(body.knownHostnames)
            ? body.knownHostnames.filter((v) => typeof v === "string").slice(0, 200)
            : undefined;
        const cfg = resolveAiConfig();
        let scrubResult = null;
        try {
            scrubResult = await scrubForAi({
                configText,
                freeTextFields: freeText ? { description: freeText } : undefined,
                knownEntities: knownHostnames ? { hostnames: knownHostnames } : undefined,
                ipMode,
                presidioConfig: getPresidioConfigFromResolved(cfg),
                actor: {
                    userId: user.id,
                    email: user.email,
                    ipAddress: getClientIp(req),
                },
            });
            const sampleRehydrateInput = [
                scrubResult.payload.freeTextFields.description ?? "",
                scrubResult.payload.configText,
            ]
                .filter(Boolean)
                .join("\n\n");
            res.json({
                scrubbedText: sampleRehydrateInput,
                rehydratedSample: scrubResult.rehydrate(sampleRehydrateInput),
                summary: scrubResult.summary,
                stagesRan: scrubResult.summary.stagesRan,
                presidioStatus: scrubResult.summary.presidioStatus,
            });
        }
        catch (err) {
            if (err instanceof ScrubberError) {
                res.status(422).json({
                    error: err.code,
                    message: err.message,
                });
                return;
            }
            res.status(500).json({
                error: "scrub_failed",
                message: "Privacy airlock blocked preview due to an unexpected error.",
            });
        }
        finally {
            scrubResult?.clear();
        }
    });
    // Hardened AI Diagnostics endpoint (Operator/Admin with MFA; Viewer strictly blocked)
    app.post("/api/ai/diagnose", requireAuth, requireRole(["operator", "admin"]), requireMfaForMutations, async (req, res) => {
        const user = req.nodeusUser;
        const body = (req.body ?? {});
        const freeTextFields = {};
        if (typeof body.incidentTitle === "string") {
            freeTextFields.title = body.incidentTitle.slice(0, 300);
        }
        if (typeof body.deterministicSummary === "string") {
            freeTextFields.summary = body.deterministicSummary.slice(0, 4000);
        }
        if (typeof body.interfaceErrors === "string") {
            freeTextFields.counters = body.interfaceErrors.slice(0, 2000);
        }
        const configText = typeof body.configExcerpt === "string" ? body.configExcerpt.slice(0, 64_000) : "";
        const knownHostnames = typeof body.hostname === "string" && body.hostname.trim() ? [body.hostname.trim()] : [];
        const knownBuildings = typeof body.building === "string" && body.building.trim() ? [body.building.trim()] : [];
        const result = await diagnoseWithAi({
            configText,
            freeTextFields,
            knownEntities: {
                hostnames: knownHostnames,
                buildingNames: knownBuildings,
            },
            actor: {
                userId: user.id,
                email: user.email,
                ipAddress: getClientIp(req),
            },
        });
        if (result.status === "busy") {
            res.status(429).json(result);
            return;
        }
        res.json(result);
    });
    // Strict Read-Only SSH Command Allowlist endpoints (Operator/Admin)
    app.get("/api/diagnostics/actions", requireAuth, requireRole(["operator", "admin"]), (_req, res) => {
        res.json({ actions: READ_ONLY_ACTION_CATALOG });
    });
    app.post("/api/diagnostics/preview-command", requireAuth, requireRole(["operator", "admin"]), (req, res) => {
        const user = req.nodeusUser;
        const body = (req.body ?? {});
        const vendor = typeof body.vendor === "string" ? body.vendor.trim() : "";
        const action = typeof body.action === "string" ? body.action.trim() : "";
        const params = body.params && typeof body.params === "object" && !Array.isArray(body.params)
            ? body.params
            : {};
        const built = buildReadOnlyCommand(vendor, action, params);
        if (!built.ok) {
            recordAuditEvent({
                actorUserId: user.id,
                actorEmail: user.email,
                action: "ssh_command_rejected",
                target: `${vendor}:${action}`.slice(0, 120),
                ipAddress: getClientIp(req),
                outcome: "denied",
                metadata: { reason: built.error.slice(0, 120) },
            });
            res.status(400).json(built);
            return;
        }
        res.json(built);
    });
    // Protected monitoring & inventory API routes
    app.get("/api/state", requireAuth, (req, res) => {
        const view = cache.view;
        if (!view) {
            res.status(503).json({ error: "collecting first data" });
            return;
        }
        const summary = {};
        for (const k of SUMMARY_KEYS)
            summary[k] = view[k];
        res.json({
            ...summary,
            events: view.events
                .filter((e) => !String(e.message).startsWith("ifPhysAddress"))
                .slice(0, 8),
            logged_in: true,
            login_enabled: true,
            role: req.nodeusUser.role,
            campus3d: campusAvailable() &&
                (getServerDataMode() === "demo" || getSiteProfile().mapPack === "sunway_campus")
                ? "/campus-map"
                : null,
            sample: !cache.liveSources.librenms && !cache.liveSources.netbox,
            now: Date.now() / 1000,
        });
    });
    app.use("/campus-map", (req, res) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
            res.status(405).json({ error: "method not allowed" });
            return;
        }
        const mapAllowed = getServerDataMode() === "demo" ||
            getSiteProfile().mapPack === "sunway_campus" ||
            req.query.sandbox === "1" ||
            String(req.headers.referer || "").includes("sandbox=1");
        if (!mapAllowed) {
            res.status(404).json({ error: "No 3D site map configured for this workspace" });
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
    app.get("/api/events", requireAuth, (_req, res) => {
        const view = cache.view;
        if (!view) {
            res.status(503).json({ error: "collecting first data" });
            return;
        }
        res.json(view.events);
    });
    app.get("/api/nodeus/status", requireAuth, (_req, res) => {
        const dataMode = getServerDataMode();
        const seedCidrs = (process.env.NODEUS_SEED_CIDRS || "10.10.0.0/21")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        const seedRouters = (process.env.NODEUS_SEED_ROUTERS || "10.10.0.254,10.10.0.253")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        const sshUser = process.env.NODEUS_SSH_USER || "nodeus_ro";
        const sshPort = Number(process.env.NODEUS_SSH_PORT) || 22;
        const sshKeyConfigured = Boolean(process.env.NODEUS_SSH_KEY_PATH && fs.existsSync(process.env.NODEUS_SSH_KEY_PATH));
        const snmpConfigured = Boolean(process.env.NODEUS_SNMPV3_USER);
        res.json({
            mode: dataMode,
            collectorReady: dataMode === "live" && sshKeyConfigured,
            seedCidrs,
            seedRouters,
            sshUser,
            sshPort,
            sshKeyConfigured,
            snmpConfigured,
            aiGatewayConfigured: Boolean(process.env.NODEUS_AI_GATEWAY_URL),
        });
    });
    app.post("/api/nodeus/scan", requireAuth, requireRole(["operator", "admin"]), requireMfaForMutations, (req, res) => {
        const user = req.nodeusUser;
        const dataMode = getServerDataMode();
        const requestedSubnets = Array.isArray(req.body?.subnets)
            ? req.body.subnets
                .map((v) => String(v).trim())
                .filter((v) => /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(v))
            : [];
        const sshKeyConfigured = Boolean(process.env.NODEUS_SSH_KEY_PATH && fs.existsSync(process.env.NODEUS_SSH_KEY_PATH));
        if (dataMode === "live" && !sshKeyConfigured) {
            res.status(503).json({
                error: "Read-only SSH key path not found on server. Set NODEUS_SSH_KEY_PATH in .env.",
            });
            return;
        }
        const subnets = requestedSubnets.length
            ? requestedSubnets
            : (process.env.NODEUS_SEED_CIDRS || "10.10.0.0/21").split(",").map((s) => s.trim());
        recordAuditEvent({
            actorUserId: user.id,
            actorEmail: user.email,
            action: "network_scan_started",
            target: subnets.join(", "),
            ipAddress: getClientIp(req),
            outcome: "success",
            metadata: { mode: dataMode, subnetCount: subnets.length },
        });
        res.json({
            mode: dataMode,
            startedAt: new Date().toISOString(),
            subnets,
            message: dataMode === "live"
                ? "Live ICMP + LLDP + Read-Only SSH crawl scheduled"
                : "Demo mode active — using seeded discovery pool",
            discovered: [],
        });
    });
    app.get("/api/device/:id", requireAuth, (req, res) => {
        const view = cache.view;
        if (!view) {
            res.status(503).json({ error: "collecting first data" });
            return;
        }
        const rawId = req.params.id;
        const idParam = Array.isArray(rawId) ? rawId[0] ?? "" : rawId;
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
    app.get("/api/trace", requireAuth, requireRole(["operator", "admin"]), (req, res) => {
        const view = cache.view;
        if (!view) {
            res.status(503).json({ error: "collecting first data" });
            return;
        }
        const q = typeof req.query.q === "string" ? req.query.q.slice(0, 64) : "";
        res.json(trace(view, q));
    });
    // Deprecated legacy auth endpoints — kept closed so nothing bypasses Better Auth
    app.post("/api/login", (_req, res) => {
        res.status(410).json({ error: "Use /api/auth/sign-in/email" });
    });
    app.post("/api/logout", (_req, res) => {
        res.setHeader("Set-Cookie", "nodeus=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax");
        res.status(410).json({ error: "Use /api/auth/sign-out" });
    });
    app.post("/api/move", requireAuth, requireRole(["operator", "admin"]), requireMfaForMutations, async (req, res) => {
        const user = req.nodeusUser;
        if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
            res.status(415).json({ error: "JSON only" });
            return;
        }
        try {
            const [code, error] = await moveDevice(cache.raw.netbox, req.body, cache.liveSources.netbox);
            const body = req.body;
            if (code === 200) {
                console.log(`moved NetBox device ${body.device}: location ${String(body.expected)} -> ${body.location}`);
            }
            recordAuditEvent({
                actorUserId: user.id,
                actorEmail: user.email,
                action: "netbox_device_moved",
                target: body.device !== undefined ? String(body.device) : null,
                ipAddress: getClientIp(req),
                outcome: code === 200 ? "success" : "failure",
                metadata: {
                    httpStatus: code,
                    expectedLocation: body.expected ?? null,
                    newLocation: body.location ?? null,
                },
            });
            if (code === 200 || code === 409) {
                await cache.refreshNetBox();
            }
            res.status(code).json(error ? { error } : {});
        }
        catch (err) {
            const msg = err && typeof err === "object" && "status" in err
                ? `NetBox refused the change (HTTP ${err.status})`
                : "NetBox is unreachable";
            recordAuditEvent({
                actorUserId: user.id,
                actorEmail: user.email,
                action: "netbox_device_moved",
                ipAddress: getClientIp(req),
                outcome: "failure",
                metadata: { reason: msg },
            });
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
    }
    else {
        app.use(express.static(DIST_CLIENT));
        app.get("/{*splat}", (_req, res) => {
            res.sendFile(path.join(DIST_CLIENT, "index.html"));
        });
    }
    const refreshSeconds = Math.max(15, Number.parseInt(process.env.NODEUS_REFRESH || "60", 10) || 60);
    cache.start(refreshSeconds);
    app.listen(PORT, "0.0.0.0", () => {
        console.log(`Nodeus NOC listening on http://0.0.0.0:${PORT}`);
    });
}
void startServer();
