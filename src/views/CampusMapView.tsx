import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, RefreshCw } from "lucide-react";

type MapViewerMode = "campus" | "college-floors";

const VIEWER_URLS: Record<MapViewerMode, string> = {
  campus: "/campus-map/campus/index.html",
  "college-floors": "/campus-map/3d/index.html",
};

interface MapLoadFailure {
  url: string;
  statusCode?: number;
  reason: string;
}

export function CampusMapView() {
  const [mode, setMode] = useState<MapViewerMode>("campus");
  const [failure, setFailure] = useState<MapLoadFailure | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const frameReadyRef = useRef(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const activeUrl = VIEWER_URLS[mode];

  useEffect(() => {
    let cancelled = false;
    setFailure(null);
    frameReadyRef.current = false;

    void fetch(activeUrl, { method: "GET", cache: "no-store" })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setFailure({
            url: activeUrl,
            statusCode: res.status,
            reason: `HTTP ${res.status} ${res.statusText || "Error"}`,
          });
          return;
        }
        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("text/html")) {
          setFailure({
            url: activeUrl,
            statusCode: res.status,
            reason: `Unexpected content-type (${contentType || "unknown"})`,
          });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFailure({
          url: activeUrl,
          reason: err instanceof Error ? err.message : "Network request failed",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [activeUrl, reloadNonce]);

  // Listen for nodeus:ready from campus/index.html and detect stalled/blocked renders
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data && typeof event.data === "object" && (event.data as { type?: string }).type === "nodeus:ready") {
        frameReadyRef.current = true;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const handleIframeLoad = () => {
    const frame = iframeRef.current;
    if (!frame) return;

    try {
      const win = frame.contentWindow;
      const doc = win?.document;
      if (!win || !doc) {
        setFailure({
          url: activeUrl,
          reason: "Iframe document is inaccessible (blocked by preview sandbox/proxy rules)",
        });
        return;
      }

      // Capture runtime script/module/WebGL errors inside the embedded viewer
      win.addEventListener("error", (ev) => {
        setFailure({
          url: activeUrl,
          reason: ev.message || "3D viewer runtime error (WebGL or ES module load failed)",
        });
      });
      win.addEventListener("unhandledrejection", (ev) => {
        const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || "Module/fetch error");
        setFailure({
          url: activeUrl,
          reason: `3D viewer failed: ${msg}`,
        });
      });

      // Check after a brief moment whether WebGL canvas mounted
      window.setTimeout(() => {
        try {
          const canvas = doc.querySelector("canvas");
          if (canvas) {
            frameReadyRef.current = true;
          } else if (!frameReadyRef.current) {
            setFailure((prev) =>
              prev ?? {
                url: activeUrl,
                reason:
                  mode === "college-floors"
                    ? "3D canvas did not initialize (external Three.js CDN or WebGL may be blocked in this preview)"
                    : "3D canvas did not initialize inside preview iframe",
              },
            );
          }
        } catch {
          // Cross-origin access denied after load
        }
      }, 2500);
    } catch {
      setFailure({
        url: activeUrl,
        reason: "Blocked by iframe sandbox or cross-origin proxy rules",
      });
    }
  };

  return (
    <div className="space-y-3">
      {/* Minimal top view switcher + direct New Tab link */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            role="tablist"
            aria-label="Campus 3D viewer mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "campus"}
              onClick={() => setMode("campus")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === "campus"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Campus
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "college-floors"}
              onClick={() => setMode("college-floors")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === "college-floors"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              College floors
            </button>
          </div>

          <a
            href={activeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-slate-300 hover:text-slate-950 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors whitespace-nowrap"
          >
            <span>Open 3D Map in New Tab</span>
            <ExternalLink className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          </a>
        </div>

        <span className="font-mono text-[11px] text-slate-500 hidden sm:inline truncate">
          {activeUrl}
        </span>
      </div>

      {/* Visible error banner if endpoint or iframe render fails */}
      {failure && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold text-amber-950">
                3D Map preview issue ({failure.statusCode ? `HTTP ${failure.statusCode}` : "Render / Sandbox"})
              </p>
              <p className="text-amber-800 break-all">
                Failed URL: <span className="font-mono font-medium">{failure.url}</span> — {failure.reason}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100/60 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
            <a
              href={activeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              <span>Open 3D Map in New Tab</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}

      <iframe
        ref={iframeRef}
        key={`${activeUrl}-${reloadNonce}`}
        src={activeUrl}
        sandbox="allow-scripts allow-same-origin"
        title={mode === "campus" ? "Sunway Campus 3D Map" : "Sunway College Floors 3D Map"}
        onLoad={handleIframeLoad}
        onError={() =>
          setFailure({
            url: activeUrl,
            reason: "Iframe failed to load",
          })
        }
        className="w-full h-[calc(100vh-140px)] min-h-[600px] border border-slate-200 rounded-lg bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
      />
    </div>
  );
}
