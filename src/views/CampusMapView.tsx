import { useEffect, useMemo, useRef, useState } from "react";
import type { SwitchDevice } from "../types/nodeus";
import { switchesForMap } from "../services/summaries";
import { AlertTriangle, ExternalLink, GitBranch, Map as MapIcon, RefreshCw } from "lucide-react";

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

export interface CampusMapViewProps {
  allowSunwayMap?: boolean;
  devices?: SwitchDevice[];
  onSelectDevice?: (deviceId: string) => void;
  onOpenTopology?: () => void;
}

const NO_DEVICES: SwitchDevice[] = [];

export function CampusMapView({
  allowSunwayMap = false,
  devices = NO_DEVICES,
  onSelectDevice,
  onOpenTopology,
}: CampusMapViewProps) {
  const [mode, setMode] = useState<MapViewerMode>("campus");
  const [failure, setFailure] = useState<MapLoadFailure | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const frameReadyRef = useRef(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const activeUrl = VIEWER_URLS[mode];
  const onMap = useMemo(() => switchesForMap(devices), [devices]);

  useEffect(() => {
    if (!allowSunwayMap) return;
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
  }, [activeUrl, reloadNonce, allowSunwayMap]);

  // Listen for nodeus:ready from campus/index.html and detect stalled/blocked renders
  useEffect(() => {
    const frame = () => iframeRef.current?.contentWindow;
    // Names and status only. Sent when empty too: that clears the map's own sample switches.
    const send = () =>
      frame()?.postMessage({ type: "nodeus:switches", v: 1, buildings: onMap.buildings }, window.location.origin);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame() || !event.data || typeof event.data !== "object") return;
      const { type, name } = event.data as { type?: string; name?: unknown };
      if (type === "nodeus:ready") {
        frameReadyRef.current = true;
        send();
      }
      if (type === "nodeus:select") {
        const hit = devices.find((d) => d.hostname === name);
        if (hit) onSelectDevice?.(hit.id);
      }
    };
    window.addEventListener("message", onMessage);
    if (frameReadyRef.current) send();
    return () => window.removeEventListener("message", onMessage);
  }, [devices, onMap, onSelectDevice]);

  if (!allowSunwayMap) {
    return (
      <div className="rounded-lg border border-[#e8e8ec] bg-white px-6 py-16 text-center space-y-4">
        <div className="mx-auto h-11 w-11 rounded-lg border border-[#e8e8ec] bg-[#fafafa] flex items-center justify-center">
          <MapIcon className="h-5 w-5 text-[#52525b]" aria-hidden="true" />
        </div>
        <div className="max-w-md mx-auto space-y-1.5">
          <h2 className="text-sm font-semibold text-[#0e0e10]">
            No 3D site map configured for this workspace
          </h2>
          <p className="text-xs text-[#52525b] leading-relaxed">
            Site map packs are opt-in per installation. Use logical Topology to inspect core-to-edge
            LLDP/CDP links across your approved devices.
          </p>
        </div>
        {onOpenTopology && (
          <div className="pt-1">
            <button
              type="button"
              onClick={onOpenTopology}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272a] transition-colors whitespace-nowrap"
            >
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Topology</span>
            </button>
          </div>
        )}
      </div>
    );
  }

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
            className="inline-flex items-center gap-1 rounded-lg border border-[#d7d7db] bg-[#e9e9eb] p-1"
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
                  ? "bg-[#0e0e10] text-white font-semibold"
                  : "text-[#54514b] hover:text-[#0e0e10]"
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
                  ? "bg-[#0e0e10] text-white font-semibold"
                  : "text-[#54514b] hover:text-[#0e0e10]"
              }`}
            >
              College floors
            </button>
          </div>

          {/* On its own, the campus viewer has no live switches and would show samples */}
          {mode === "college-floors" && (
            <a
              href={activeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#c4c4ca] bg-[#ffffff] px-3 py-2 text-xs font-medium text-[#0e0e10] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
            >
              <span>Open 3D Map in New Tab</span>
              <ExternalLink className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
            </a>
          )}
        </div>

        {mode === "campus" && onMap.missing.length > 0 && (
          <span className="text-xs text-[#6e6a62]" title={onMap.missing.join("\n")}>
            {onMap.missing.length} switches are not on this map: no floor on record, or a building it does not have
          </span>
        )}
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
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100/60 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
            <a
              href={activeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a2e] transition-colors"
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
        className="w-full h-[calc(100vh-140px)] min-h-[600px] border border-[#c4c4ca] rounded-lg bg-[#ffffff]"
      />
    </div>
  );
}
