import crypto from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { admin, twoFactor } from "better-auth/plugins";
import { ac, normalizeRole, roleRequiresMfa, roles } from "../src/shared/auth-roles.js";
import { db } from "./db.js";
import { recordAuditEvent } from "./security-audit.js";

const isProd = process.env.NODE_ENV === "production";
const rawSecret = (process.env.BETTER_AUTH_SECRET || "").trim();

let authSecret: string;
if (isProd) {
  if (!rawSecret || rawSecret.length < 32) {
    throw new Error(
      "[auth] BETTER_AUTH_SECRET must be set and at least 32 characters in production. Generate with: openssl rand -base64 32",
    );
  }
  authSecret = rawSecret;
} else if (!rawSecret || rawSecret.length < 32) {
  console.warn(
    "[auth] WARNING: BETTER_AUTH_SECRET is missing or <32 chars. Using an ephemeral in-memory secret for this dev session (sessions reset on restart). Set BETTER_AUTH_SECRET in .env.",
  );
  authSecret = crypto.randomBytes(32).toString("base64url");
} else {
  authSecret = rawSecret;
}

export const AUTH_BASE_URL = (
  process.env.BETTER_AUTH_URL || `http://localhost:${Number(process.env.PORT) || 3000}`
).replace(/\/+$/, "");

const isHttps = AUTH_BASE_URL.startsWith("https://");
const parsedUrl = new URL(AUTH_BASE_URL);
export const TRUSTED_PROXY_IP_HEADER = (process.env.TRUSTED_PROXY_IP_HEADER || "")
  .trim()
  .toLowerCase();

const passkeyRpId = (process.env.PASSKEY_RP_ID || parsedUrl.hostname || "localhost").trim();
const passkeyRpName = (process.env.PASSKEY_RP_NAME || "Nodeus").trim();

/**
 * A second factor only counts if this session used it. TOTP is asked at every password sign-in;
 * a passkey is not, so a passkey-only account counts only in a session the passkey made.
 */
export function isMfaEnrolled(
  user: { id: string; twoFactorEnabled?: unknown },
  session: object,
): boolean {
  if (user.twoFactorEnabled) return true;
  return Boolean((session as { passkeyVerified?: unknown }).passkeyVerified) && getUserPasskeyCount(user.id) > 0;
}

/** Changing sign-in factors. Once one exists, only a session that used it may do this. */
const FACTOR_PATHS = new Set([
  "/two-factor/enable",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/delete-passkey",
  "/passkey/update-passkey",
]);

/** Account changes are recorded here, so no browser can skip or invent them. */
const AUDITED: Record<string, string> = {
  "/two-factor/verify-totp": "totp_enabled",
  "/two-factor/disable": "totp_disabled",
  "/two-factor/generate-backup-codes": "backup_codes_regenerated",
  "/passkey/verify-registration": "passkey_added",
  "/passkey/delete-passkey": "passkey_deleted",
  "/passkey/update-passkey": "passkey_renamed",
  "/admin/create-user": "user_created",
  "/admin/update-user": "user_updated",
  "/admin/set-role": "user_role_changed",
  "/admin/set-user-password": "user_password_set",
  "/admin/ban-user": "user_banned",
  "/admin/unban-user": "user_unbanned",
  "/admin/remove-user": "user_removed",
  "/admin/revoke-user-session": "user_session_revoked",
  "/admin/revoke-user-sessions": "user_sessions_revoked",
  "/admin/impersonate-user": "user_impersonated",
  "/sign-out": "sign_out",
};

interface Actor {
  id: string;
  email: string;
  sessionId: string;
  hadTotp: boolean;
}

const requestIp = (headers: Headers | undefined) =>
  headers?.get(TRUSTED_PROXY_IP_HEADER || "x-client-ip")?.split(",")[0].trim() ?? null;

// Calls made by the server itself (first-run setup, create-admin) carry no headers and are skipped
const beforeAuth = createAuthMiddleware(async (ctx) => {
  const path = ctx.path ?? "";
  if (!ctx.headers) return;
  const adminChange =
    path.startsWith("/admin/") && ctx.method !== "GET" && path !== "/admin/stop-impersonating";
  if (!adminChange && !FACTOR_PATHS.has(path) && !(path in AUDITED)) return;
  const current = await getSessionFromCtx(ctx);
  if (!current) return;
  const user = current.user as typeof current.user & { role?: unknown; twoFactorEnabled?: boolean | null };
  const enrolled = isMfaEnrolled(user, current.session);
  const needsFactor = adminChange && roleRequiresMfa(normalizeRole(user.role)) && !enrolled;
  const needsPasskey = FACTOR_PATHS.has(path) && !enrolled && getUserPasskeyCount(user.id) > 0;
  if (needsFactor || needsPasskey) {
    recordAuditEvent({
      actorUserId: user.id,
      actorEmail: user.email,
      action: "access_denied_mfa_required",
      target: `/api/auth${path}`,
      ipAddress: requestIp(ctx.headers),
      outcome: "denied",
    });
    throw new APIError("FORBIDDEN", {
      code: "mfa_required",
      message: getUserPasskeyCount(user.id)
        ? "Sign out, then sign in with your passkey to do this."
        : "Enable TOTP or register a passkey before performing this action.",
    });
  }
  const actor: Actor = {
    id: user.id,
    email: user.email,
    sessionId: current.session.id,
    hadTotp: Boolean(user.twoFactorEnabled),
  };
  Object.assign(ctx.context, { nodeusActor: actor });
});

const afterAuth = createAuthMiddleware(async (ctx) => {
  const path = ctx.path ?? "";
  const actor = (ctx.context as { nodeusActor?: Actor }).nodeusActor;
  if (!actor || !(path in AUDITED) || ctx.context.returned instanceof Error) return;
  // Checking a code while TOTP is already on changes nothing
  if (path === "/two-factor/verify-totp" && actor.hadTotp) return;
  if (path === "/passkey/verify-registration") {
    // The session that registered the passkey has just used it
    db.prepare(`UPDATE "session" SET passkeyVerified = 1 WHERE id = ?`).run(actor.sessionId);
  }
  const body = (ctx.body ?? {}) as { email?: unknown; userId?: unknown; role?: unknown };
  const target =
    typeof body.email === "string"
      ? body.email
      : typeof body.userId === "string"
        ? ((db.prepare(`SELECT email FROM "user" WHERE id = ?`).get(body.userId) as { email: string } | undefined)
            ?.email ?? body.userId)
        : actor.email;
  recordAuditEvent({
    actorUserId: actor.id,
    actorEmail: actor.email,
    action: AUDITED[path],
    target,
    ipAddress: requestIp(ctx.headers),
    outcome: "success",
    metadata: body.role === undefined ? undefined : { role: String(body.role) },
  });
});

export const auth = betterAuth({
  appName: "Nodeus",
  secret: authSecret,
  baseURL: AUTH_BASE_URL,
  trustedOrigins: [AUTH_BASE_URL],
  database: db,
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 12,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    additionalFields: {
      passkeyVerified: { type: "boolean", required: false, input: false },
    },
  },
  hooks: { before: beforeAuth, after: afterAuth },
  databaseHooks: {
    session: {
      create: {
        before: async (session, ctx) => {
          const previous = ctx?.context.session?.session as { passkeyVerified?: unknown } | undefined;
          const passkeyVerified =
            ctx?.path === "/passkey/verify-authentication" || Boolean(previous?.passkeyVerified);
          return { data: { ...session, passkeyVerified } };
        },
      },
    },
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/two-factor/*": { window: 60, max: 10 },
    },
  },
  advanced: {
    useSecureCookies: isHttps,
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
    },
    database: {
      joins: true,
    },
    ipAddress: {
      ipAddressHeaders: TRUSTED_PROXY_IP_HEADER
        ? [TRUSTED_PROXY_IP_HEADER]
        : ["x-client-ip"],
    },
  },
  plugins: [
    twoFactor({
      issuer: "Nodeus",
    }),
    passkey({
      rpID: passkeyRpId,
      rpName: passkeyRpName,
      origin: AUTH_BASE_URL,
    }),
    admin({
      ac,
      roles,
      defaultRole: "viewer",
    }),
  ],
});

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureAuthSchema(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(auth.options);
      if (toBeCreated.length > 0 || toBeAdded.length > 0) {
        console.log(
          `[auth] running Better Auth SQLite migrations (create: ${toBeCreated.length}, alter: ${toBeAdded.length})`,
        );
        await runMigrations();
      } else {
        console.log("[auth] Better Auth SQLite schema is up to date");
      }
    })();
  }
  return schemaReadyPromise;
}

export function getTotalUserCount(): number {
  try {
    const row = db.prepare(`SELECT COUNT(*) AS count FROM "user"`).get() as
      | { count: number }
      | undefined;
    return row?.count ?? 0;
  } catch (err) {
    // Fail closed: a read error must not read as "no users" and unlock first-run bootstrap
    console.error("[auth] could not count users; treating the install as already set up:", err);
    return 1;
  }
}

export function getUserPasskeyCount(userId: string): number {
  try {
    const row = db
      .prepare(`SELECT COUNT(*) AS count FROM "passkey" WHERE userId = ?`)
      .get(userId) as { count: number } | undefined;
    return row?.count ?? 0;
  } catch {
    return 0;
  }
}
