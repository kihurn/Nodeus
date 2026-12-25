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
    <div className="min-h-screen bg-[#f0f0f1] text-[#0e0e10] flex flex-col lg:flex-row">
      {/* Left Obsidian Brand Panel */}
      <aside className="hidden lg:flex lg:w-[44%] xl:w-[42%] bg-[#0e0e10] border-r border-[#2e2e33] text-[#f5f4f0] flex-col justify-between p-10 xl:p-14">
        <div className="space-y-8">
          <NodeusLogo tone="dark" />
          <div className="space-y-3 max-w-md pt-6">
            <div className="h-[2px] w-10 bg-[#fcbd1c] rounded-full" aria-hidden="true" />
            <h1 className="font-display text-3xl font-bold tracking-[-0.03em] text-[#f5f4f0] leading-tight">
              Campus network telemetry, gated for operators.
            </h1>
            <p className="text-sm text-[#b0aca5] leading-relaxed">
              Sign in with your assigned Nodeus account, authenticator app, or registered passkey
              to inspect live switch health, topology reachability, and assurance logs.
            </p>
          </div>
        </div>

        <div className="space-y-3 border-t border-[#2e2e33] pt-6 text-xs text-[#b0aca5]">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-[#fcbd1c] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Public self-registration is disabled. Access is provisioned by an administrator and
              tracked in an append-only security audit log.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <Lock className="h-4 w-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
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

        <div key={step} className="nodeus-rise w-full max-w-[420px] rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth p-7 sm:p-8 space-y-6">
          {step === "two-factor" ? (
            <>
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-[#0e0e10]">
                  <KeyRound className="h-4 w-4 text-[#d97706]" aria-hidden="true" />
                  <h2 className="text-lg font-semibold tracking-tight">Two-Factor Verification</h2>
                </div>
                <p className="text-xs text-[#54514b] leading-relaxed">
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
                    className="block text-xs font-medium text-[#0e0e10]"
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
                    className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-sm tracking-widest text-[#0e0e10] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                    required
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-[#54514b] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={trustDevice}
                    onChange={(e) => setTrustDevice(e.target.checked)}
                    className="rounded border-[#c4c4ca] text-[#0e0e10] focus:ring-[#fcbd1c]/70"
                  />
                  <span>Trust this device for 30 days</span>
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-md border border-[#0e0e10] bg-[#0e0e10] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2a2e] disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
                >
                  {busy ? "Verifying..." : "Verify & Continue"}
                </button>
              </form>

              <div className="flex items-center justify-between gap-2 border-t border-[#d7d7db] pt-4 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setUseBackupCode((prev) => !prev);
                    setTwoFactorCode("");
                    setError(null);
                  }}
                  className="text-[#54514b] hover:text-[#0e0e10] underline underline-offset-2"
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
                  className="text-[#6e6a62] hover:text-[#0e0e10]"
                >
                  Back to sign in
                </button>
              </div>
            </>
          ) : bootstrapMode ? (
            <>
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-[#0e0e10]">
                  <UserPlus className="h-4 w-4 text-[#d97706]" aria-hidden="true" />
                  <h2 className="text-lg font-semibold tracking-tight">Initial Admin Setup</h2>
                </div>
                <p className="text-xs text-[#54514b] leading-relaxed">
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
                    className="block text-xs font-medium text-[#0e0e10]"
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
                    className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 text-xs text-[#0e0e10] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="bootstrap-email"
                    className="block text-xs font-medium text-[#0e0e10]"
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
                    className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 text-xs text-[#0e0e10] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="bootstrap-password"
                    className="block text-xs font-medium text-[#0e0e10]"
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
                    className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 text-xs text-[#0e0e10] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-md border border-[#0e0e10] bg-[#0e0e10] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2a2e] disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
                >
                  {busy ? "Creating administrator..." : "Create Admin Account"}
                </button>
              </form>

              <p className="text-[11px] text-[#6e6a62] border-t border-[#d7d7db] pt-3.5 leading-relaxed">
                After signing in, enroll an authenticator app or passkey in Settings &rarr; Security
                to unlock operator actions.
              </p>

              {import.meta.env.DEV && onDevPreviewLogin && (
                <div className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#54514b]">
                    Dev preview: <span className="font-mono font-semibold text-[#0e0e10]">admin</span> /{" "}
                    <span className="font-mono font-semibold text-[#0e0e10]">admin</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setBootstrapMode(false);
                      setEmail("admin");
                      setPassword("admin");
                      setError(null);
                    }}
                    className="rounded border border-[#d7d7db] bg-white px-2 py-1 font-medium text-[#0e0e10] hover:bg-[#e9e9eb] whitespace-nowrap"
                  >
                    Use Sign In
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold tracking-tight text-[#0e0e10]">
                  Sign in to Nodeus
                </h2>
                <p className="text-xs text-[#54514b]">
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
                    className="block text-xs font-medium text-[#0e0e10]"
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
                    className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 text-xs text-[#0e0e10] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="signin-password"
                    className="block text-xs font-medium text-[#0e0e10]"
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
                    className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 text-xs text-[#0e0e10] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-md border border-[#0e0e10] bg-[#0e0e10] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2a2e] disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
                >
                  {busy ? "Signing in..." : "Sign in"}
                </button>
              </form>

              <div className="relative flex items-center py-0.5">
                <div className="grow border-t border-[#d7d7db]" />
                <span className="mx-3 text-[10px] font-mono uppercase tracking-wider text-[#6e6a62]">
                  or
                </span>
                <div className="grow border-t border-[#d7d7db]" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePasskeySignIn()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-4 py-2 text-xs font-semibold text-[#0e0e10] hover:bg-[#e9e9eb] disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
              >
                <Fingerprint className="h-4 w-4 text-[#0e0e10]" aria-hidden="true" />
                <span>Sign in with Passkey</span>
              </button>

              <p className="text-[11px] text-[#6e6a62] leading-relaxed">
                No account? Ask an administrator. Administrators who are locked out can run{" "}
                <span className="font-mono text-[#0e0e10]">nodeus admin create</span> on the server.
              </p>

              {import.meta.env.DEV && onDevPreviewLogin && (
                <div className="flex items-center justify-between gap-2 border-t border-[#d7d7db] pt-3 text-[11px] text-[#6e6a62]">
                  <span>
                    Dev preview: <span className="font-mono text-[#0e0e10]">admin</span> /{" "}
                    <span className="font-mono text-[#0e0e10]">admin</span>
                  </span>
                  {needsBootstrap && (
                    <button
                      type="button"
                      onClick={() => setBootstrapMode(true)}
                      className="text-[#54514b] hover:text-[#0e0e10] underline underline-offset-2"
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
