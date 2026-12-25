import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  Fingerprint,
  KeyRound,
  Lock,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { NodeusLogo } from "../components/NodeusLogo";
import { apiFetch, authClient } from "../lib/auth-client";

interface AuthViewProps {
  needsBootstrap: boolean;
  onAuthenticated: () => Promise<void> | void;
  onDevPreviewLogin?: () => void;
}

export function AuthView({
  needsBootstrap,
  onAuthenticated,
  onDevPreviewLogin,
}: AuthViewProps) {
  const [step, setStep] = useState<"credentials" | "two-factor">("credentials");
  const [bootstrapMode, setBootstrapMode] = useState(needsBootstrap);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [trustDevice, setTrustDevice] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (password.length < 12) {
      setError("Password must be at least 12 characters long.");
      return;
    }

    setBusy(true);
    try {
      const res = await apiFetch("/api/setup/bootstrap", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        if (payload.error === "setup_locked") {
          setBootstrapMode(false);
          setError("Initial setup is already complete. Please sign in.");
        } else {
          setError(payload.error || "Could not create the initial administrator account.");
        }
        return;
      }

      const signInRes = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
      });

      if (signInRes.error) {
        setBootstrapMode(false);
        setNotice("Admin account created. Sign in to finish setup and enroll MFA.");
        return;
      }

      await onAuthenticated();
    } catch {
      setError("Unable to reach the Nodeus authentication server.");
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (
      import.meta.env.DEV &&
      onDevPreviewLogin &&
      email.trim().toLowerCase() === "admin" &&
      password === "admin"
    ) {
      onDevPreviewLogin();
      return;
    }

    setBusy(true);
    try {
      const res = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
      });
      if (res.error) {
        setError(res.error.message || "Invalid email or password.");
        return;
      }
      if (
        res.data &&
        typeof res.data === "object" &&
        "twoFactorRedirect" in res.data &&
        Boolean((res.data as { twoFactorRedirect?: boolean }).twoFactorRedirect)
      ) {
        setStep("two-factor");
        setTwoFactorCode("");
        return;
      }
      await onAuthenticated();
    } catch {
      setError("Unable to reach the Nodeus authentication server.");
    } finally {
      setBusy(false);
    }
  };

  const handlePasskeySignIn = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await authClient.signIn.passkey();
      if (res?.error) {
        setError(
          res.error.message ||
            "Passkey sign-in failed. Confirm you are accessing Nodeus on the configured origin.",
        );
        return;
      }
      await onAuthenticated();
    } catch {
      setError(
        "Passkeys are unavailable on this browser or origin. Use your email and password instead.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyTwoFactor = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const code = twoFactorCode.trim();
      if (!code) {
        setError(useBackupCode ? "Enter a backup recovery code." : "Enter the 6-digit code.");
        return;
      }

      const res = useBackupCode
        ? await authClient.twoFactor.verifyBackupCode({
            code,
            trustDevice,
          })
        : await authClient.twoFactor.verifyTotp({
            code,
            trustDevice,
          });

      if (res.error) {
        setError(res.error.message || "Verification code was rejected.");
        return;
      }
      await onAuthenticated();
    } catch {
      setError("Verification failed. Please check the code and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col lg:flex-row">
      {/* Left Obsidian Brand Panel */}
      <aside className="hidden lg:flex lg:w-[44%] xl:w-[42%] bg-ink border-r border-side-line text-side-ink flex-col justify-between p-10 xl:p-14">
        <div className="space-y-8">
          <NodeusLogo tone="dark" />
          <div className="space-y-3 max-w-md pt-6">
            <div className="h-[2px] w-10 bg-gold rounded-full" aria-hidden="true" />
            <h1 className="font-display text-3xl font-bold tracking-[-0.03em] text-side-ink leading-tight">
              Campus network telemetry, gated for operators.
            </h1>
            <p className="text-sm text-side-muted leading-relaxed">
              Sign in with your assigned Nodeus account, authenticator app, or registered passkey
              to inspect live switch health, topology reachability, and assurance logs.
            </p>
          </div>
        </div>

        <div className="space-y-3 border-t border-side-line pt-6 text-xs text-side-muted">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-gold shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Public self-registration is disabled. Access is provisioned by an administrator and
              tracked in an append-only security audit log.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <Lock className="h-4 w-4 text-up shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Stateful HTTP-only sessions protect all telemetry endpoints. Operators and admins
              require MFA for write actions.
            </p>
          </div>
        </div>
      </aside>

      {/* Right Crisp White Authentication Card */}
      <main className="flex-1 flex flex-col items-center justify-center p-6 sm:p-10">
        <div className="lg:hidden mb-8">
          <NodeusLogo tone="light" />
        </div>

        <div key={step} className="nodeus-rise w-full max-w-[420px] rounded-lg border border-hairline bg-surface nodeus-card-depth p-7 sm:p-8 space-y-6">
          {step === "two-factor" ? (
            <>
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-ink">
                  <KeyRound className="h-4 w-4 text-warn" aria-hidden="true" />
                  <h2 className="text-lg font-semibold tracking-tight">Two-Factor Verification</h2>
                </div>
                <p className="text-xs text-ink-soft leading-relaxed">
                  {useBackupCode
                    ? "Enter one of your single-use recovery backup codes."
                    : "Enter the 6-digit code from your authenticator app to complete sign-in."}
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleVerifyTwoFactor(e)} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="nodeus-2fa-code"
                    className="block text-xs font-medium text-ink"
                  >
                    {useBackupCode ? "Backup recovery code" : "Authenticator code"}
                  </label>
                  <input
                    id="nodeus-2fa-code"
                    type="text"
                    autoFocus
                    autoComplete="one-time-code"
                    inputMode={useBackupCode ? "text" : "numeric"}
                    placeholder={useBackupCode ? "XXXXX-XXXXX" : "123456"}
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    className="w-full rounded-md border border-hairline bg-subtle px-3 py-2 font-mono text-sm tracking-widest text-ink placeholder:text-ink-muted focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
                    required
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-ink-soft cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={trustDevice}
                    onChange={(e) => setTrustDevice(e.target.checked)}
                    className="rounded border-strong text-ink focus:ring-gold/70"
                  />
                  <span>Trust this device for 30 days</span>
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-md border border-ink bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink-hover disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                >
                  {busy ? "Verifying..." : "Verify & Continue"}
                </button>
              </form>

              <div className="flex items-center justify-between gap-2 border-t border-hairline pt-4 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setUseBackupCode((prev) => !prev);
                    setTwoFactorCode("");
                    setError(null);
                  }}
                  className="text-ink-soft hover:text-ink underline underline-offset-2"
                >
                  {useBackupCode ? "Use authenticator code" : "Use backup code"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep("credentials");
                    setTwoFactorCode("");
                    setError(null);
                  }}
                  className="text-ink-muted hover:text-ink"
                >
                  Back to sign in
                </button>
              </div>
            </>
          ) : bootstrapMode ? (
            <>
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-ink">
                  <UserPlus className="h-4 w-4 text-warn" aria-hidden="true" />
                  <h2 className="text-lg font-semibold tracking-tight">Initial Admin Setup</h2>
                </div>
                <p className="text-xs text-ink-soft leading-relaxed">
                  No accounts exist yet. Create the first administrator account — this setup page
                  locks permanently after completion.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleBootstrap(e)} className="space-y-3.5">
                <div className="space-y-1">
                  <label
                    htmlFor="bootstrap-name"
                    className="block text-xs font-medium text-ink"
                  >
                    Full name
                  </label>
                  <input
                    id="bootstrap-name"
                    type="text"
                    autoComplete="name"
                    placeholder="Alex Tan"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-md border border-hairline bg-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="bootstrap-email"
                    className="block text-xs font-medium text-ink"
                  >
                    Work email
                  </label>
                  <input
                    id="bootstrap-email"
                    type="email"
                    autoComplete="email"
                    placeholder="admin@campus.edu"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-md border border-hairline bg-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="bootstrap-password"
                    className="block text-xs font-medium text-ink"
                  >
                    Password (minimum 12 characters)
                  </label>
                  <input
                    id="bootstrap-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    placeholder="Use a strong passphrase"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-md border border-hairline bg-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-md border border-ink bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink-hover disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                >
                  {busy ? "Creating administrator..." : "Create Admin Account"}
                </button>
              </form>

              <p className="text-[11px] text-ink-muted border-t border-hairline pt-3.5 leading-relaxed">
                After signing in, enroll an authenticator app or passkey in Settings &rarr; Security
                to unlock operator actions.
              </p>

              {import.meta.env.DEV && onDevPreviewLogin && (
                <div className="rounded-md border border-hairline bg-subtle px-3 py-2.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-ink-soft">
                    Dev preview: <span className="font-mono font-semibold text-ink">admin</span> /{" "}
                    <span className="font-mono font-semibold text-ink">admin</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setBootstrapMode(false);
                      setEmail("admin");
                      setPassword("admin");
                      setError(null);
                    }}
                    className="rounded border border-hairline bg-surface px-2 py-1 font-medium text-ink hover:bg-inset whitespace-nowrap"
                  >
                    Use Sign In
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold tracking-tight text-ink">
                  Sign in to Nodeus
                </h2>
                <p className="text-xs text-ink-soft">
                  Administrators and engineers sign in here.
                </p>
              </div>

              {notice && (
                <div
                  role="status"
                  className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900"
                >
                  {notice}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={(e) => void handlePasswordSignIn(e)} className="space-y-3.5">
                <div className="space-y-1">
                  <label
                    htmlFor="signin-email"
                    className="block text-xs font-medium text-ink"
                  >
                    {import.meta.env.DEV ? "Email or username" : "Email"}
                  </label>
                  <input
                    id="signin-email"
                    type={import.meta.env.DEV ? "text" : "email"}
                    autoComplete="username"
                    placeholder={import.meta.env.DEV ? "admin or operator@campus.edu" : "operator@campus.edu"}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-md border border-hairline bg-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="signin-password"
                    className="block text-xs font-medium text-ink"
                  >
                    Password
                  </label>
                  <input
                    id="signin-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-md border border-hairline bg-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-md border border-ink bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink-hover disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                >
                  {busy ? "Signing in..." : "Sign in"}
                </button>
              </form>

              <div className="relative flex items-center py-0.5">
                <div className="grow border-t border-hairline" />
                <span className="mx-3 text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                  or
                </span>
                <div className="grow border-t border-hairline" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePasskeySignIn()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-md border border-hairline bg-subtle px-4 py-2 text-xs font-semibold text-ink hover:bg-inset disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                <Fingerprint className="h-4 w-4 text-ink" aria-hidden="true" />
                <span>Sign in with Passkey</span>
              </button>

              <p className="text-[11px] text-ink-muted leading-relaxed">
                No account? Ask an administrator. Administrators who are locked out can run{" "}
                <span className="font-mono text-ink">nodeus admin create</span> on the server.
              </p>

              {import.meta.env.DEV && onDevPreviewLogin && (
                <div className="flex items-center justify-between gap-2 border-t border-hairline pt-3 text-[11px] text-ink-muted">
                  <span>
                    Dev preview: <span className="font-mono text-ink">admin</span> /{" "}
                    <span className="font-mono text-ink">admin</span>
                  </span>
                  {needsBootstrap && (
                    <button
                      type="button"
                      onClick={() => setBootstrapMode(true)}
                      className="text-ink-soft hover:text-ink underline underline-offset-2"
                    >
                      Admin setup
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
