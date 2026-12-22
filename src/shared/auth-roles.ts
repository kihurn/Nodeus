import { createAccessControl } from "better-auth/plugins/access";

/**
 * Shared, client-safe RBAC definition for Nodeus.
 * Zero server or database imports are permitted in this module.
 */
export const statement = {
  user: [
    "create",
    "list",
    "set-role",
    "ban",
    "delete",
    "set-password",
    "get",
    "update",
  ],
  session: ["list", "revoke", "delete"],
  device: ["read", "ack", "maintenance", "approve"],
  diagnostics: ["run_readonly"],
  backup: ["read", "download"],
  settings: ["manage_security", "manage_monitoring", "manage_ai"],
  audit: ["read"],
} as const;

export const ac = createAccessControl(statement);

export const roles = {
  viewer: ac.newRole({
    device: ["read"],
    backup: ["read"],
  }),
  operator: ac.newRole({
    device: ["read", "ack", "maintenance"],
    diagnostics: ["run_readonly"],
    backup: ["read", "download"],
  }),
  admin: ac.newRole({
    user: [
      "create",
      "list",
      "set-role",
      "ban",
      "delete",
      "set-password",
      "get",
      "update",
    ],
    session: ["list", "revoke", "delete"],
    device: ["read", "ack", "maintenance", "approve"],
    diagnostics: ["run_readonly"],
    backup: ["read", "download"],
    settings: ["manage_security", "manage_monitoring", "manage_ai"],
    audit: ["read"],
  }),
};

export type NodeusRole = keyof typeof roles;

export function normalizeRole(raw: unknown): NodeusRole {
  if (raw === "admin" || raw === "operator" || raw === "viewer") {
    return raw;
  }
  return "viewer";
}

export function roleRequiresMfa(role: NodeusRole): boolean {
  return role === "operator" || role === "admin";
}

export const ROLE_DISPLAY_LABELS: Record<NodeusRole, string> = {
  viewer: "Viewer",
  operator: "Operator",
  admin: "Admin",
};
