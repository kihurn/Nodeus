import { passkeyClient } from "@better-auth/passkey/client";
import { adminClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { isSandboxModeActive } from "../services/runtimeDataProvider";
import { ac, roles } from "../shared/auth-roles";

export const authClient = createAuthClient({
  baseURL: typeof window !== "undefined" ? window.location.origin : "http://localhost:3000",
  plugins: [
    twoFactorClient(),
    passkeyClient(),
    adminClient({
      ac,
      roles,
    }),
  ],
});

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-Requested-With", "nodeus-ui");
  if (isSandboxModeActive()) {
    headers.set("X-Nodeus-Sandbox", "true");
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(input, {
    ...init,
    headers,
    credentials: "include",
  });
}

/** Calls the API and returns its JSON; a failure becomes an Error with a readable message. */
export async function apiJson<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await apiFetch(path, {
    method: init.method,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!res.ok) throw new Error(data.message ?? data.error ?? `Request failed (HTTP ${res.status}).`);
  return data;
}

export async function recordClientAuditEvent(
  action: string,
  target?: string,
  outcome: "success" | "failure" | "denied" = "success",
  metadata?: Record<string, unknown>,
): Promise<void> {
  try {
    await apiFetch("/api/security/audit-event", {
      method: "POST",
      body: JSON.stringify({ action, target, outcome, metadata }),
    });
  } catch {
    // Best-effort audit logging from client-initiated plugin flows
  }
}
