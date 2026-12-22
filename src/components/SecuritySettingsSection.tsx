import { useCallback, useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  Fingerprint,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  Pencil,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { apiFetch, authClient, recordClientAuditEvent } from "../lib/auth-client";
import {
  ROLE_DISPLAY_LABELS,
  type NodeusRole,
} from "../shared/auth-roles";
import { formatRelativeTime } from "../utils/time";

export interface AuthSecurityStatus {
  user: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
  };
  role: NodeusRole;
  twoFactorEnabled: boolean;
  passkeyCount: number;
  mfaRequired: boolean;
  mfaEnrolled: boolean;
}

interface PasskeyItem {
  id: string;
  name?: string | null;
  createdAt?: string | Date;
}

interface ActiveSessionItem {
  id: string;
  userId: string;
  userEmail: string | null;
  userName: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  isCurrent: boolean;
}

interface AdminUserItem {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  banned?: boolean | null;
  twoFactorEnabled?: boolean | null;
  createdAt?: string | Date;
}

interface AuditLogItem {
  id: string;
  created_at: string;
  actor_email: string | null;
  action: string;
  target: string | null;
  ip_address: string | null;
  outcome: string;
}

interface SecuritySettingsSectionProps {
  securityStatus: AuthSecurityStatus | null;
  onRefreshSecurityStatus: () => Promise<void>;
  isDevPreview?: boolean;
}

function downloadTextFile(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function SecuritySettingsSection({
  securityStatus,
  onRefreshSecurityStatus,
  isDevPreview = false,
}: SecuritySettingsSectionProps) {
  const isAdmin = securityStatus?.role === "admin";
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; message: string } | null>(null);

  // TOTP Enrollment / Management state
  const [totpPassword, setTotpPassword] = useState("");
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpBackupCodes, setTotpBackupCodes] = useState<string[] | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState("");
  const [totpStage, setTotpStage] = useState<"idle" | "verify" | "disable" | "regen">("idle");

  // Passkey state
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [newPasskeyName, setNewPasskeyName] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Active Sessions state
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [sessionScope, setSessionScope] = useState<"mine" | "all">("mine");
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Admin: Users & Roles
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState<NodeusRole>("viewer");
  const [creatingUser, setCreatingUser] = useState(false);

  // Admin: Security Audit Log
  const [auditItems, setAuditItems] = useState<AuditLogItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const showOk = (message: string) => {
    setFeedback({ kind: "ok", message });
  };
  const showErr = (message: string) => {
    setFeedback({ kind: "err", message });
  };

  const loadPasskeys = useCallback(async () => {
    try {
      const res = await authClient.passkey.listUserPasskeys();
      if (res.data && Array.isArray(res.data)) {
        setPasskeys(res.data as PasskeyItem[]);
      }
    } catch {
      // ignore offline
    }
  }, []);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const query = isAdmin && sessionScope === "all" ? "?scope=all" : "";
      const res = await apiFetch(`/api/security/sessions${query}`);
      if (res.ok) {
        const payload = (await res.json()) as { sessions?: ActiveSessionItem[] };
        setSessions(payload.sessions ?? []);
      }
    } finally {
      setLoadingSessions(false);
    }
  }, [isAdmin, sessionScope]);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    try {
      const res = await authClient.admin.listUsers({ query: { limit: 100 } });
      if (res.data && "users" in res.data && Array.isArray(res.data.users)) {
        setUsers(res.data.users as AdminUserItem[]);
      }
    } finally {
      setLoadingUsers(false);
    }
  }, [isAdmin]);

  const loadAudit = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingAudit(true);
    try {
      const res = await apiFetch("/api/security/audit?limit=40&offset=0");
      if (res.ok) {
        const payload = (await res.json()) as { items?: AuditLogItem[]; total?: number };
        setAuditItems(payload.items ?? []);
        setAuditTotal(payload.total ?? 0);
      }
    } finally {
      setLoadingAudit(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!securityStatus) return;
    void loadPasskeys();
    void loadSessions();
    if (securityStatus.role === "admin") {
      void loadUsers();
      void loadAudit();
    }
  }, [securityStatus, loadPasskeys, loadSessions, loadUsers, loadAudit]);

  if (!securityStatus) {
    return (
      <section
        aria-label="Security and access control"
        className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth p-6"
      >
        <div className="flex items-start gap-2.5 text-xs text-[#54514b]">
          <ShieldAlert className="h-4 w-4 text-[#d97706] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            {isDevPreview ? (
              <>
                <p className="font-semibold text-[#21201e]">Dev preview session active</p>
                <p>
                  You are signed in with the temporary <span className="font-mono">admin</span> /{" "}
                  <span className="font-mono">admin</span> preview login. Sign out and complete{" "}
                  <span className="font-medium text-[#21201e]">Initial Admin Setup</span> to test
                  real sessions, MFA (TOTP &amp; passkeys), user roles, and the audit log.
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold text-[#21201e]">Authentication server offline</p>
                <p>
                  Start the Nodeus backend (<span className="font-mono">server.ts</span>) to manage
                  accounts, MFA (TOTP &amp; passkeys), active sessions, and the security audit log.
                </p>
              </>
            )}
          </div>
        </div>
      </section>
    );
  }

  const handleStartTotpEnroll = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setTotpBusy(true);
    try {
      const res = await authClient.twoFactor.enable({
        password: totpPassword,
        issuer: "Nodeus",
      });
      if (res.error || !res.data) {
        showErr(res.error?.message || "Could not start authenticator enrollment.");
        return;
      }
      const data = res.data as { totpURI?: string; backupCodes?: string[] };
      if (!data.totpURI) {
        showErr("Server did not return a TOTP provisioning URI.");
        return;
      }
      // Render QR code strictly inside the browser; never transmit totpURI externally
      const qrDataUrl = await QRCode.toDataURL(data.totpURI, {
        width: 192,
        margin: 1,
        color: { dark: "#21201e", light: "#ffffff" },
      });
      setTotpQrDataUrl(qrDataUrl);
      setTotpBackupCodes(data.backupCodes ?? []);
      setTotpPassword("");
      setTotpStage("verify");
    } catch {
      showErr("Authenticator enrollment failed.");
    } finally {
      setTotpBusy(false);
    }
  };

  const handleConfirmTotp = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setTotpBusy(true);
    try {
      const res = await authClient.twoFactor.verifyTotp({
        code: totpVerifyCode.trim(),
      });
      if (res.error) {
        showErr(res.error.message || "Invalid 6-digit code. Try again.");
        return;
      }
      await recordClientAuditEvent("totp_enabled", securityStatus.user.email, "success");
      setTotpQrDataUrl(null);
      setTotpVerifyCode("");
      setTotpStage("idle");
      showOk("Authenticator app enabled. Save your backup recovery codes before leaving this page.");
      await onRefreshSecurityStatus();
      await loadAudit();
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisableTotp = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setTotpBusy(true);
    try {
      const res = await authClient.twoFactor.disable({
        password: totpPassword,
      });
      if (res.error) {
        showErr(res.error.message || "Could not disable authenticator app.");
        return;
      }
      await recordClientAuditEvent("totp_disabled", securityStatus.user.email, "success");
      setTotpPassword("");
      setTotpBackupCodes(null);
      setTotpStage("idle");
      showOk("Authenticator app removed from your account.");
      await onRefreshSecurityStatus();
      await loadAudit();
    } finally {
      setTotpBusy(false);
    }
  };

  const handleRegenBackupCodes = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setTotpBusy(true);
    try {
      const res = await authClient.twoFactor.generateBackupCodes({
        password: totpPassword,
      });
      if (res.error || !res.data) {
        showErr(res.error?.message || "Could not regenerate backup codes.");
        return;
      }
      const data = res.data as { backupCodes?: string[] };
      setTotpBackupCodes(data.backupCodes ?? []);
      setTotpPassword("");
      setTotpStage("idle");
      await recordClientAuditEvent(
        "backup_codes_regenerated",
        securityStatus.user.email,
        "success",
      );
      showOk("New backup codes generated. Previous backup codes are now invalid.");
      await loadAudit();
    } finally {
      setTotpBusy(false);
    }
  };

  const handleAddPasskey = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setPasskeyBusy(true);
    try {
      const friendlyName = newPasskeyName.trim() || "Workstation Passkey";
      const res = await authClient.passkey.addPasskey({ name: friendlyName });
      if (res?.error) {
        showErr(res.error.message || "Could not register passkey on this device/origin.");
        return;
      }
      setNewPasskeyName("");
      await recordClientAuditEvent("passkey_added", friendlyName, "success");
      showOk(`Registered passkey "${friendlyName}".`);
      await loadPasskeys();
      await onRefreshSecurityStatus();
      await loadAudit();
    } catch {
      showErr("Passkey registration was cancelled or is unsupported on this origin.");
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleRenamePasskey = async (id: string) => {
    const nextName = renameDraft.trim();
    if (!nextName) return;
    setFeedback(null);
    try {
      const res = await authClient.passkey.updatePasskey({ id, name: nextName });
      if (res.error) {
        showErr(res.error.message || "Could not rename passkey.");
        return;
      }
      await recordClientAuditEvent("passkey_renamed", nextName, "success");
      setRenamingId(null);
      setRenameDraft("");
      await loadPasskeys();
      await loadAudit();
    } catch {
      showErr("Could not rename passkey.");
    }
  };

  const handleDeletePasskey = async (id: string, label: string) => {
    setFeedback(null);
    try {
      const res = await authClient.passkey.deletePasskey({ id });
      if (res.error) {
        showErr(res.error.message || "Could not delete passkey.");
        return;
      }
      await recordClientAuditEvent("passkey_deleted", label, "success");
      showOk(`Removed passkey "${label}".`);
      await loadPasskeys();
      await onRefreshSecurityStatus();
      await loadAudit();
    } catch {
      showErr("Could not delete passkey.");
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setFeedback(null);
    const res = await apiFetch("/api/security/sessions/revoke", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    });
    if (!res.ok) {
      showErr("Failed to revoke session.");
      return;
    }
    showOk("Session revoked.");
    await loadSessions();
    await loadAudit();
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (newUserPassword.length < 12) {
      showErr("User password must be at least 12 characters.");
      return;
    }
    setCreatingUser(true);
    try {
      const email = newUserEmail.trim().toLowerCase();
      const res = await authClient.admin.createUser({
        name: newUserName.trim(),
        email,
        password: newUserPassword,
        role: newUserRole,
      });
      if (res.error) {
        showErr(res.error.message || "Could not create user.");
        return;
      }
      await recordClientAuditEvent("user_created", email, "success", { role: newUserRole });
      setNewUserName("");
      setNewUserEmail("");
      setNewUserPassword("");
      setNewUserRole("viewer");
      showOk(`Created account for ${email} (${ROLE_DISPLAY_LABELS[newUserRole]}).`);
      await loadUsers();
      await loadAudit();
    } finally {
      setCreatingUser(false);
    }
  };

  const handleChangeUserRole = async (userId: string, email: string, role: NodeusRole) => {
    setFeedback(null);
    const res = await authClient.admin.setRole({ userId, role });
    if (res.error) {
      showErr(res.error.message || "Could not update role.");
      return;
    }
    await recordClientAuditEvent("user_role_changed", email, "success", { role });
    showOk(`Updated ${email} to ${ROLE_DISPLAY_LABELS[role]}.`);
    await loadUsers();
    await loadAudit();
  };

  const handleToggleBan = async (userId: string, email: string, currentlyBanned: boolean) => {
    setFeedback(null);
    const res = currentlyBanned
      ? await authClient.admin.unbanUser({ userId })
      : await authClient.admin.banUser({ userId, banReason: "Disabled by administrator" });
    if (res.error) {
      showErr(res.error.message || "Could not update user status.");
      return;
    }
    await recordClientAuditEvent(
      currentlyBanned ? "user_unbanned" : "user_banned",
      email,
      "success",
    );
    showOk(currentlyBanned ? `Restored ${email}.` : `Suspended ${email}.`);
    await loadUsers();
    await loadAudit();
  };

  const handleRevokeAllForUser = async (userId: string, email: string) => {
    setFeedback(null);
    const res = await authClient.admin.revokeUserSessions({ userId });
    if (res.error) {
      showErr(res.error.message || "Could not revoke user sessions.");
      return;
    }
    showOk(`Revoked all active sessions for ${email}.`);
    await loadSessions();
    await loadAudit();
  };

  return (
    <section aria-label="Security and access control" className="space-y-6">
      {/* Section Header */}
      <div className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#d7d7db] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#21201e] shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#21201e]">
                Security, MFA &amp; Access Control
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  securityStatus.mfaEnrolled
                    ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                    : securityStatus.mfaRequired
                      ? "border-amber-200 bg-amber-50 text-[#b45309]"
                      : "border-[#d7d7db] bg-[#e9e9eb] text-[#54514b]"
                }`}
              >
                {securityStatus.mfaEnrolled
                  ? "MFA ACTIVE"
                  : securityStatus.mfaRequired
                    ? "MFA REQUIRED"
                    : "MFA OPTIONAL"}
              </span>
            </div>
            <p className="text-xs text-[#54514b]">
              Signed in as{" "}
              <span className="font-mono text-[#21201e]">{securityStatus.user.email}</span> · Role:{" "}
              <span className="font-semibold text-[#21201e]">
                {ROLE_DISPLAY_LABELS[securityStatus.role]}
              </span>
            </p>
          </div>
        </div>

        {feedback && (
          <div
            role={feedback.kind === "err" ? "alert" : "status"}
            className={`rounded-md border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
              feedback.kind === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            {feedback.kind === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Row 1: TOTP + Passkeys */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Authenticator App (TOTP) */}
          <div className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] p-4 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-[#21201e] flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-[#d97706]" aria-hidden="true" />
                  <span>Authenticator App (TOTP)</span>
                </h3>
                <p className="text-[11px] text-[#6e6a62]">
                  QR codes are generated locally in your browser.
                </p>
              </div>
              <span
                className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded border ${
                  securityStatus.twoFactorEnabled
                    ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                    : "border-[#c4c4ca] bg-white text-[#6e6a62]"
                }`}
              >
                {securityStatus.twoFactorEnabled ? "Enabled" : "Not set"}
              </span>
            </div>

            {totpStage === "verify" && totpQrDataUrl && (
              <form onSubmit={(e) => void handleConfirmTotp(e)} className="space-y-3 bg-white border border-[#d7d7db] rounded-md p-3.5">
                <div className="flex flex-col sm:flex-row items-center gap-4">
                  <img
                    src={totpQrDataUrl}
                    alt="TOTP Authenticator QR Code"
                    className="h-36 w-36 rounded border border-[#d7d7db] bg-white p-1 shrink-0"
                  />
                  <div className="space-y-2 text-xs text-[#54514b]">
                    <p className="font-semibold text-[#21201e]">Scan with your authenticator app</p>
                    <p className="leading-relaxed">
                      Then enter the 6-digit verification code below to finish enabling TOTP.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="123456"
                    value={totpVerifyCode}
                    onChange={(e) => setTotpVerifyCode(e.target.value)}
                    className="w-36 rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-1.5 font-mono text-xs tracking-widest text-[#21201e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                    required
                  />
                  <button
                    type="submit"
                    disabled={totpBusy}
                    className="rounded-md border border-[#21201e] bg-[#21201e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-60"
                  >
                    {totpBusy ? "Verifying..." : "Verify & Enable"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTotpStage("idle");
                      setTotpQrDataUrl(null);
                    }}
                    className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-1.5 text-xs text-[#54514b] hover:text-[#21201e]"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {totpBackupCodes && totpBackupCodes.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#b45309]">
                    Save these one-time backup codes
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(totpBackupCodes.join("\n"));
                        showOk("Backup codes copied to clipboard.");
                      }}
                      className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-[#21201e] hover:bg-amber-100/50"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      Copy
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextFile(
                          "nodeus-backup-codes.txt",
                          totpBackupCodes.join("\n") + "\n",
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-[#21201e] hover:bg-amber-100/50"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      Download
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-[#21201e]">
                  {totpBackupCodes.map((code) => (
                    <span
                      key={code}
                      className="rounded border border-amber-200 bg-white px-2 py-1 text-center"
                    >
                      {code}
                    </span>
                  ))}
                </div>
                <p className="text-[11px] text-[#54514b]">
                  These codes are displayed only once. Store them in your password manager.
                </p>
              </div>
            )}

            {!securityStatus.twoFactorEnabled && totpStage === "idle" && (
              <form onSubmit={(e) => void handleStartTotpEnroll(e)} className="flex flex-wrap gap-2">
                <input
                  type="password"
                  placeholder="Current password"
                  value={totpPassword}
                  onChange={(e) => setTotpPassword(e.target.value)}
                  className="flex-1 min-w-[160px] rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs text-[#21201e] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                  required
                />
                <button
                  type="submit"
                  disabled={totpBusy}
                  className="rounded-md border border-[#21201e] bg-[#21201e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-60 whitespace-nowrap"
                >
                  {totpBusy ? "Preparing..." : "Enable Authenticator"}
                </button>
              </form>
            )}

            {securityStatus.twoFactorEnabled && totpStage === "idle" && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTotpStage("regen");
                    setTotpPassword("");
                  }}
                  className="rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#e9e9eb]"
                >
                  Regenerate Backup Codes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTotpStage("disable");
                    setTotpPassword("");
                  }}
                  className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  Disable TOTP
                </button>
              </div>
            )}

            {(totpStage === "disable" || totpStage === "regen") && (
              <form
                onSubmit={(e) =>
                  void (totpStage === "disable"
                    ? handleDisableTotp(e)
                    : handleRegenBackupCodes(e))
                }
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="password"
                  placeholder="Confirm current password"
                  value={totpPassword}
                  onChange={(e) => setTotpPassword(e.target.value)}
                  className="flex-1 min-w-[160px] rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs text-[#21201e] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                  required
                />
                <button
                  type="submit"
                  disabled={totpBusy}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-60 whitespace-nowrap ${
                    totpStage === "disable"
                      ? "border-red-700 bg-red-700 text-white hover:bg-red-800"
                      : "border-[#21201e] bg-[#21201e] text-white hover:bg-[#36332f]"
                  }`}
                >
                  {totpBusy
                    ? "Working..."
                    : totpStage === "disable"
                      ? "Confirm Disable"
                      : "Generate Codes"}
                </button>
                <button
                  type="button"
                  onClick={() => setTotpStage("idle")}
                  className="rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 text-xs text-[#54514b]"
                >
                  Cancel
                </button>
              </form>
            )}
          </div>

          {/* WebAuthn Passkeys */}
          <div className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] p-4 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-[#21201e] flex items-center gap-1.5">
                  <Fingerprint className="h-3.5 w-3.5 text-[#21201e]" aria-hidden="true" />
                  <span>Passkeys (WebAuthn)</span>
                </h3>
                <p className="text-[11px] text-[#6e6a62]">
                  Hardware keys, Touch ID, or Windows Hello for phishing-resistant sign-in.
                </p>
              </div>
              <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded border border-[#c4c4ca] bg-white text-[#21201e]">
                {passkeys.length} registered
              </span>
            </div>

            <form onSubmit={(e) => void handleAddPasskey(e)} className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Friendly name (e.g. MacBook Touch ID)"
                value={newPasskeyName}
                onChange={(e) => setNewPasskeyName(e.target.value)}
                className="flex-1 min-w-[160px] rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs text-[#21201e] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              />
              <button
                type="submit"
                disabled={passkeyBusy}
                className="rounded-md border border-[#21201e] bg-[#21201e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-60 whitespace-nowrap"
              >
                {passkeyBusy ? "Prompting..." : "Add Passkey"}
              </button>
            </form>

            {passkeys.length === 0 ? (
              <p className="text-xs text-[#6e6a62] border-t border-[#d7d7db] pt-3">
                No passkeys registered yet.
              </p>
            ) : (
              <ul className="divide-y divide-[#d7d7db] border-t border-[#d7d7db]">
                {passkeys.map((pk) => {
                  const label = pk.name || "Unnamed passkey";
                  return (
                    <li key={pk.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      {renamingId === pk.id ? (
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            className="flex-1 rounded border border-[#d7d7db] bg-white px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRenamePasskey(pk.id)}
                            className="rounded bg-[#21201e] px-2 py-1 text-[11px] text-white"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            className="rounded border border-[#d7d7db] bg-white px-2 py-1 text-[11px] text-[#54514b]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="min-w-0">
                            <p className="font-medium text-[#21201e] truncate">{label}</p>
                            {pk.createdAt && (
                              <p className="font-mono text-[10px] text-[#6e6a62]">
                                Added {formatRelativeTime(String(pk.createdAt))}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={`Rename passkey ${label}`}
                              onClick={() => {
                                setRenamingId(pk.id);
                                setRenameDraft(label);
                              }}
                              className="rounded p-1.5 text-[#6e6a62] hover:bg-white hover:text-[#21201e]"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete passkey ${label}`}
                              onClick={() => void handleDeletePasskey(pk.id, label)}
                              className="rounded p-1.5 text-[#6e6a62] hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Row 2: Active Sessions */}
        <div className="rounded-md border border-[#d7d7db] bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d7d7db] px-4 py-3 bg-[#f5f5f6]">
            <div className="flex items-center gap-2">
              <MonitorSmartphone className="h-4 w-4 text-[#21201e]" aria-hidden="true" />
              <h3 className="text-xs font-semibold text-[#21201e]">Active Sessions</h3>
            </div>
            <div className="flex items-center gap-2">
              {isAdmin && (
                <div className="inline-flex rounded-md border border-[#d7d7db] bg-white overflow-hidden text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSessionScope("mine")}
                    className={`px-2.5 py-1 ${
                      sessionScope === "mine"
                        ? "bg-[#21201e] text-white font-medium"
                        : "text-[#54514b] hover:bg-[#f0f0f1]"
                    }`}
                  >
                    Mine
                  </button>
                  <button
                    type="button"
                    onClick={() => setSessionScope("all")}
                    className={`px-2.5 py-1 ${
                      sessionScope === "all"
                        ? "bg-[#21201e] text-white font-medium"
                        : "text-[#54514b] hover:bg-[#f0f0f1]"
                    }`}
                  >
                    All Users
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => void loadSessions()}
                disabled={loadingSessions}
                className="inline-flex items-center gap-1 rounded-md border border-[#d7d7db] bg-white px-2.5 py-1 text-[11px] text-[#54514b] hover:text-[#21201e]"
              >
                <RefreshCw className={`h-3 w-3 ${loadingSessions ? "animate-spin" : ""}`} aria-hidden="true" />
                Refresh
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#d7d7db] bg-[#e9e9eb]/60 text-[11px] font-medium text-[#6e6a62]">
                  {isAdmin && sessionScope === "all" && <th className="py-2 px-4">User</th>}
                  <th className="py-2 px-4">IP Address</th>
                  <th className="py-2 px-3">Client</th>
                  <th className="py-2 px-3">Created</th>
                  <th className="py-2 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#d7d7db]/60">
                {sessions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isAdmin && sessionScope === "all" ? 5 : 4}
                      className="py-4 px-4 text-[#6e6a62]"
                    >
                      No active sessions found.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.id} className="hover:bg-[#f5f5f6]">
                      {isAdmin && sessionScope === "all" && (
                        <td className="py-2 px-4 font-mono text-[11px] text-[#21201e] whitespace-nowrap">
                          {s.userEmail || s.userId}
                        </td>
                      )}
                      <td className="py-2 px-4 font-mono text-[11px] text-[#21201e] whitespace-nowrap">
                        {s.ipAddress || "local"}
                        {s.isCurrent && (
                          <span className="ml-2 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#059669]">
                            Current
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-[11px] text-[#54514b] max-w-[260px] truncate">
                        {s.userAgent || "Unknown browser"}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[#6e6a62] whitespace-nowrap">
                        {s.createdAt ? formatRelativeTime(s.createdAt) : "—"}
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        {!s.isCurrent && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeSession(s.id)}
                            className="inline-flex items-center gap-1 rounded border border-[#d7d7db] bg-white px-2 py-1 text-[11px] text-[#54514b] hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                          >
                            <LogOut className="h-3 w-3" aria-hidden="true" />
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Admin Only: Users & Roles */}
      {isAdmin && (
        <div className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d7d7db] px-5 py-4">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#21201e]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#21201e]">Users &amp; Roles</h2>
                <p className="text-[11px] text-[#6e6a62]">
                  Provision accounts and enforce least-privilege access (Viewer, Operator, Admin).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={loadingUsers}
              className="inline-flex items-center gap-1 rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-1.5 text-xs text-[#21201e] hover:bg-[#e9e9eb]"
            >
              <RefreshCw className={`h-3 w-3 ${loadingUsers ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </button>
          </div>

          <form
            onSubmit={(e) => void handleCreateUser(e)}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 border-b border-[#d7d7db] bg-[#f5f5f6] p-4"
          >
            <input
              type="text"
              placeholder="Full name"
              value={newUserName}
              onChange={(e) => setNewUserName(e.target.value)}
              className="rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              required
            />
            <input
              type="email"
              placeholder="user@campus.edu"
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
              className="rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              required
            />
            <input
              type="password"
              placeholder="Temp password (12+ chars)"
              minLength={12}
              value={newUserPassword}
              onChange={(e) => setNewUserPassword(e.target.value)}
              className="rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              required
            />
            <select
              value={newUserRole}
              onChange={(e) => setNewUserRole(e.target.value as NodeusRole)}
              aria-label="New user role"
              className="rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 text-xs text-[#21201e] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            >
              <option value="viewer">Viewer</option>
              <option value="operator">Operator</option>
              <option value="admin">Admin</option>
            </select>
            <button
              type="submit"
              disabled={creatingUser}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#21201e] bg-[#21201e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-60 whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{creatingUser ? "Adding..." : "Add User"}</span>
            </button>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#d7d7db] bg-[#e9e9eb]/60 text-[11px] font-medium text-[#6e6a62]">
                  <th className="py-2.5 px-4">Account</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">MFA</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#d7d7db]/60">
                {users.map((u) => {
                  const roleValue =
                    u.role === "admin" || u.role === "operator" ? u.role : "viewer";
                  const isSelf = u.id === securityStatus.user.id;
                  return (
                    <tr key={u.id} className="hover:bg-[#f5f5f6]">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <p className="font-medium text-[#21201e]">
                          {u.name}
                          {isSelf && (
                            <span className="ml-1.5 font-mono text-[10px] text-[#6e6a62]">(you)</span>
                          )}
                        </p>
                        <p className="font-mono text-[11px] text-[#6e6a62]">{u.email}</p>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <select
                          aria-label={`Role for ${u.email}`}
                          value={roleValue}
                          disabled={isSelf}
                          onChange={(e) =>
                            void handleChangeUserRole(
                              u.id,
                              u.email,
                              e.target.value as NodeusRole,
                            )
                          }
                          className="rounded border border-[#d7d7db] bg-white px-2 py-1 text-xs disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                        >
                          <option value="viewer">Viewer</option>
                          <option value="operator">Operator</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            u.twoFactorEnabled
                              ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                              : "border-[#d7d7db] bg-[#f0f0f1] text-[#6e6a62]"
                          }`}
                        >
                          {u.twoFactorEnabled ? "TOTP On" : "TOTP Off"}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            u.banned
                              ? "border-red-200 bg-red-50 text-red-700"
                              : "border-emerald-200 bg-emerald-50 text-[#059669]"
                          }`}
                        >
                          {u.banned ? "Suspended" : "Active"}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRevokeAllForUser(u.id, u.email)}
                          className="rounded border border-[#d7d7db] bg-white px-2 py-1 text-[11px] text-[#54514b] hover:bg-[#e9e9eb] hover:text-[#21201e]"
                        >
                          Revoke sessions
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleBan(u.id, u.email, Boolean(u.banned))
                            }
                            className={`rounded border px-2 py-1 text-[11px] ${
                              u.banned
                                ? "border-emerald-200 bg-emerald-50 text-[#059669] hover:bg-emerald-100"
                                : "border-red-200 bg-white text-red-700 hover:bg-red-50"
                            }`}
                          >
                            {u.banned ? "Restore" : "Suspend"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Admin Only: Security Audit Log */}
      {isAdmin && (
        <div className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d7d7db] px-5 py-4">
            <div className="flex items-center gap-2">
              <ScrollText className="h-4 w-4 text-[#21201e]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#21201e]">Security Audit Log</h2>
                <p className="text-[11px] text-[#6e6a62]">
                  Append-only record of auth, RBAC, MFA, and operator actions ({auditTotal} total)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadAudit()}
              disabled={loadingAudit}
              className="inline-flex items-center gap-1 rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-1.5 text-xs text-[#21201e] hover:bg-[#e9e9eb]"
            >
              <RefreshCw className={`h-3 w-3 ${loadingAudit ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#d7d7db] bg-[#e9e9eb]/60 text-[11px] font-medium text-[#6e6a62]">
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-3">Actor</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Target</th>
                  <th className="py-2.5 px-3">IP</th>
                  <th className="py-2.5 px-4 text-right">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#d7d7db]/60">
                {auditItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 px-4 text-[#6e6a62]">
                      No security audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  auditItems.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#f5f5f6]">
                      <td
                        className="py-2 px-4 font-mono text-[11px] text-[#6e6a62] whitespace-nowrap"
                        title={ev.created_at}
                      >
                        {formatRelativeTime(ev.created_at)}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[#21201e] whitespace-nowrap">
                        {ev.actor_email || "system"}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[#21201e] whitespace-nowrap">
                        {ev.action}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[#54514b] max-w-[200px] truncate">
                        {ev.target || "—"}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[#6e6a62] whitespace-nowrap">
                        {ev.ip_address || "—"}
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        <span
                          className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            ev.outcome === "success"
                              ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                              : ev.outcome === "denied"
                                ? "border-amber-200 bg-amber-50 text-[#b45309]"
                                : "border-red-200 bg-red-50 text-red-700"
                          }`}
                        >
                          {ev.outcome}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
