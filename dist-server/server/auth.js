import crypto from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { admin, twoFactor } from "better-auth/plugins";
import { ac, roles } from "../src/shared/auth-roles.js";
import { db } from "./db.js";
const isProd = process.env.NODE_ENV === "production";
const rawSecret = (process.env.BETTER_AUTH_SECRET || "").trim();
let authSecret;
if (isProd) {
    if (!rawSecret || rawSecret.length < 32) {
        throw new Error("[auth] BETTER_AUTH_SECRET must be set and at least 32 characters in production. Generate with: openssl rand -base64 32");
    }
    authSecret = rawSecret;
}
else if (!rawSecret || rawSecret.length < 32) {
    console.warn("[auth] WARNING: BETTER_AUTH_SECRET is missing or <32 chars. Using an ephemeral in-memory secret for this dev session (sessions reset on restart). Set BETTER_AUTH_SECRET in .env.");
    authSecret = crypto.randomBytes(32).toString("base64url");
}
else {
    authSecret = rawSecret;
}
export const AUTH_BASE_URL = (process.env.BETTER_AUTH_URL || `http://localhost:${Number(process.env.PORT) || 3000}`).replace(/\/+$/, "");
const isHttps = AUTH_BASE_URL.startsWith("https://");
const parsedUrl = new URL(AUTH_BASE_URL);
export const TRUSTED_PROXY_IP_HEADER = (process.env.TRUSTED_PROXY_IP_HEADER || "")
    .trim()
    .toLowerCase();
const passkeyRpId = (process.env.PASSKEY_RP_ID || parsedUrl.hostname || "localhost").trim();
const passkeyRpName = (process.env.PASSKEY_RP_NAME || "Nodeus").trim();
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
let schemaReadyPromise = null;
export async function ensureAuthSchema() {
    if (!schemaReadyPromise) {
        schemaReadyPromise = (async () => {
            const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(auth.options);
            if (toBeCreated.length > 0 || toBeAdded.length > 0) {
                console.log(`[auth] running Better Auth SQLite migrations (create: ${toBeCreated.length}, alter: ${toBeAdded.length})`);
                await runMigrations();
            }
            else {
                console.log("[auth] Better Auth SQLite schema is up to date");
            }
        })();
    }
    return schemaReadyPromise;
}
export function getTotalUserCount() {
    try {
        const row = db.prepare(`SELECT COUNT(*) AS count FROM "user"`).get();
        return row?.count ?? 0;
    }
    catch {
        return 0;
    }
}
export function getUserPasskeyCount(userId) {
    try {
        const row = db
            .prepare(`SELECT COUNT(*) AS count FROM "passkey" WHERE userId = ?`)
            .get(userId);
        return row?.count ?? 0;
    }
    catch {
        return 0;
    }
}
