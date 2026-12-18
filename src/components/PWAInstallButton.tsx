import { useState } from "react";
import { Download, Smartphone, X } from "lucide-react";
import { useOnlineStatus, usePWAInstall } from "../hooks/usePWAInstall";

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 rounded-md border border-slate-900 bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 ${
          compact ? "px-2.5 py-1.5 text-xs font-medium" : "px-3 py-1.5 text-xs font-semibold"
        }`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
          compact ? "px-2.5 py-1.5 text-xs font-medium" : "px-3 py-1.5 text-xs font-semibold"
        }`}
      >
        <Smartphone className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
        <span>{isIOS ? "Install on iOS" : "Install PWA"}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Nodeus as a Progressive Web App"
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {isIOS ? "Install Nodeus on iPhone / iPad" : "Install Nodeus Web App"}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Run Nodeus standalone from your Home Screen or desktop dock with offline shell caching and alert notifications.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-xs text-slate-700 list-decimal list-inside">
                <li>
                  Tap the <span className="font-semibold text-slate-900">Share</span> button in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and select{" "}
                  <span className="font-semibold text-slate-900">Add to Home Screen</span>.
                </li>
                <li>
                  Launch <span className="font-semibold text-slate-900">Nodeus</span> from your Home Screen to enable mobile push alerts.
                </li>
              </ol>
            ) : (
              <ol className="space-y-2 text-xs text-slate-700 list-decimal list-inside">
                <li>
                  Open Nodeus in a direct browser tab (outside an embedded preview frame).
                </li>
                <li>
                  Click the browser address bar{" "}
                  <span className="font-semibold text-slate-900">Install Nodeus</span> icon or use{" "}
                  <span className="font-semibold text-slate-900">Browser Menu → Install app</span>.
                </li>
                <li>
                  On Android Chrome, tap{" "}
                  <span className="font-semibold text-slate-900">Add to Home screen</span> to receive mobile web push alerts.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-md border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 shadow-md">
      <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
      <span>Offline Mode — Cached telemetry shell active</span>
    </div>
  );
}
