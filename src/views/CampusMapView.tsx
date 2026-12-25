import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Download, ExternalLink, GitBranch, Map as MapIcon, MapPin, Redo2, RefreshCw, Undo2, Upload, Wifi } from "lucide-react";
import { useAppInfo } from "../components/AppContext";
import { ImportSite, PlacePanel, SpotPanel } from "../components/MapSpots";
import { ActionError, useAction } from "../hooks/useAction";
import { apiJson } from "../lib/auth-client";
import { campusFeed, NO_SPOTS, unplaced, type CampusSpots, type MapSpot, type SpotKind } from "../services/campusMap";
import type { SwitchDevice } from "../types/nodeus";

const MAP_URL = "/campus-map/campus/index.html";

interface MapLoadFailure {
  url: string;
  statusCode?: number;
  reason: string;
}

export interface CampusMapViewProps {
  allowSunwayMap?: boolean;
  /** False for the sample data, which has no places */
  live?: boolean;
  devices?: SwitchDevice[];
  onSelectDevice?: (deviceId: string) => void;
  onOpenTopology?: () => void;
}

const NO_DEVICES: SwitchDevice[] = [];

type Place = Omit<MapSpot, "id"> & { id?: string };
/** One change on the map. No "before": it was placed. No "after": it was removed. */
interface Step {
  before: Place | null;
  after: Place | null;
}

const plainButton = "border-strong bg-surface text-ink hover:bg-inset";
const toolButton = "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-40";

export function CampusMapView({
  allowSunwayMap = false,
  live = false,
  devices = NO_DEVICES,
  onSelectDevice,
  onOpenTopology,
}: CampusMapViewProps) {
  const [failure, setFailure] = useState<MapLoadFailure | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const frameReadyRef = useRef(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const { canOperate } = useAppInfo();
  const [places, setPlaces] = useState<CampusSpots | null>(null);
  const [heat, setHeat] = useState(false);
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<SpotKind>("switch");
  /** The floor open in the viewer */
  const [view, setView] = useState<{ building: string; floor: string; name: string } | null>(null);
  const [chosen, setChosen] = useState<string | undefined>();
  const [spotId, setSpotId] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  /** Every marker can be dragged */
  const [moveMode, setMoveMode] = useState(false);
  const [undo, setUndo] = useState<Step[]>([]);
  const [redo, setRedo] = useState<Step[]>([]);
  const [note, setNote] = useState("");
  const [importing, setImporting] = useState(false);
  /** Changes are saved one after the other, in the order they were made */
  const saving = useRef({ count: 0, last: Promise.resolve(true) });
  const action = useAction();
  const canEdit = live && canOperate && places !== null;

  const load = useCallback(async () => {
    const now = await apiJson<CampusSpots>("/api/map");
    // While a change is being saved the answer can be older than what is on screen
    if (!saving.current.count) setPlaces(now);
  }, []);
  useEffect(() => {
    if (!allowSunwayMap || !live) return;
    // A round that fails keeps what is on screen; the page says elsewhere that the server is away
    const run = () => void load().catch(() => undefined);
    run();
    const timer = window.setInterval(run, 30_000);
    return () => window.clearInterval(timer);
  }, [allowSunwayMap, live, load]);

  const known = places ?? NO_SPOTS;
  const onMap = useMemo(() => campusFeed(devices, known), [devices, known]);
  const spot = known.spots.find((s) => s.id === spotId);
  const listKind = spot?.kind ?? kind;
  const waiting = useMemo(
    () => unplaced(listKind, devices, known, view?.building ?? "", view?.floor ?? ""),
    [listKind, devices, known, view],
  );
  const panel = editing || Boolean(spot);
  const placing = Boolean(chosen || (moving && spot));
  useEffect(() => {
    if (!placing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setChosen(undefined);
      setMoving(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [placing]);

  /** Takes one place from what it was to what it should be, on screen at once and then on the server. */
  const change = ({ before, after }: Step): Promise<boolean> => {
    const old = before ?? after!;
    // By its device: a place that was removed and put back has another id
    const id = known.spots.find((s) => (old.deviceId ? s.deviceId === old.deviceId : s.id === old.id))?.id;
    if (before && after) {
      setPlaces((p) => p && { ...p, spots: p.spots.map((s) => (s.id === id ? { ...s, x: after.x, y: after.y } : s)) });
    }
    saving.current.count++;
    const run = async () => {
      const ok = await action.run(() =>
        !before
          ? apiJson("/api/map/spots", { method: "POST", body: after })
          : apiJson(`/api/map/spots/${id}`, after ? { method: "PATCH", body: { x: after.x, y: after.y } } : { method: "DELETE" }),
      );
      if (!--saving.current.count) await load().catch(() => undefined);
      return ok;
    };
    return (saving.current.last = saving.current.last.then(run));
  };

  const edit = async (step: Step) => {
    setNote("");
    setUndo((u) => [...u, step]);
    setRedo([]);
    const ok = await change(step);
    // An empty place cannot be put back: a place is made for a device
    if (!ok || !(step.after ?? step.before)?.deviceId) setUndo((u) => u.filter((s) => s !== step));
    return ok;
  };

  const stepBack = async (back: boolean) => {
    const step = (back ? undo : redo).at(-1);
    if (!step) return;
    const { before, after } = step;
    const ok = await change(back ? { before: after, after: before } : step);
    (back ? setUndo : setRedo)((list) => list.filter((s) => s !== step));
    if (!ok) return;
    (back ? setRedo : setUndo)((list) => [...list, step]);
    const place = after ?? before!;
    const what = before && after ? "move" : before ? "removal" : "placing";
    // It can be on another floor than the one on screen
    setNote(`${back ? "Undone" : "Redone"}: ${what} of ${place.label}, ${place.building.toUpperCase()} floor ${place.floor}`);
  };

  const placeAt = async (at: { building: string; floor: string; x: number; y: number }) => {
    if (moving && spot) {
      setMoving(false);
      await edit({ before: spot, after: { ...spot, x: at.x, y: at.y } });
    } else if (chosen) {
      // The next one on this floor is chosen by itself: a floor can have dozens
      const here = waiting.filter((d) => d.here);
      const next = here[here.findIndex((d) => d.id === chosen) + 1]?.id;
      const label = waiting.find((d) => d.id === chosen)?.name ?? "";
      setChosen(undefined);
      const ok = await edit({ before: null, after: { ...at, kind, deviceId: chosen, label } });
      setChosen(ok ? next : chosen);
    }
  };

  useEffect(() => {
    if (!allowSunwayMap) return;
    let cancelled = false;
    setFailure(null);
    frameReadyRef.current = false;

    void fetch(MAP_URL, { method: "GET", cache: "no-store" })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setFailure({
            url: MAP_URL,
            statusCode: res.status,
            reason: `HTTP ${res.status} ${res.statusText || "Error"}`,
          });
          return;
        }
        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("text/html")) {
          setFailure({
            url: MAP_URL,
            statusCode: res.status,
            reason: `Unexpected content-type (${contentType || "unknown"})`,
          });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFailure({
          url: MAP_URL,
          reason: err instanceof Error ? err.message : "Network request failed",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [reloadNonce, allowSunwayMap]);

  const tellMap = (message: object) => iframeRef.current?.contentWindow?.postMessage(message, window.location.origin);

  // Listen for nodeus:ready from campus/index.html and detect stalled/blocked renders
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== iframeRef.current?.contentWindow || !event.data || typeof event.data !== "object") return;
      const data = event.data as {
        type?: string; name?: string; building?: string; floor?: string; x?: number; y?: number; kind?: SpotKind; id?: string; spot?: string;
      };
      const { type } = data;
      if (type === "nodeus:ready") {
        frameReadyRef.current = true;
        send();
        sendMode();
      }
      if (type === "nodeus:view") {
        setView(data.building && data.floor ? { building: data.building, floor: data.floor, name: data.name ?? data.building } : null);
        setChosen(undefined);
        setSpotId(null);
        setMoving(false);
      }
      if (type === "nodeus:cancel") {
        setChosen(undefined);
        setMoving(false);
      }
      if (type === "nodeus:move" && typeof data.x === "number" && typeof data.y === "number") {
        const from = known.spots.find((s) => s.id === data.spot);
        if (from) void edit({ before: from, after: { ...from, x: data.x, y: data.y } });
      }
      if (type === "nodeus:point" && data.building && data.floor && typeof data.x === "number" && typeof data.y === "number") {
        void placeAt({ building: data.building, floor: data.floor, x: data.x, y: data.y });
      }
      if (type === "nodeus:select") {
        // A switch opens its details; while editing, and for access points and empty spots, the spot itself opens
        const device = data.kind === "ap" ? undefined : devices.find((d) => (data.id ? d.id === data.id : d.hostname === data.name));
        if (data.spot && (editing || !device)) {
          setSpotId(data.spot);
          setChosen(undefined);
          setMoving(false);
        } else if (device) onSelectDevice?.(device.id);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });

  const send = () =>
    // Names, status and places only. Sent when empty too: that clears the map's own sample switches.
    tellMap({ type: "nodeus:switches", v: 1, buildings: onMap.buildings, aps: live ? onMap.aps : undefined });
  const sendMode = () => tellMap({ type: "nodeus:mode", heat, placing: placing && listKind, move: editing && moveMode, spot: spotId, panel });
  useEffect(() => {
    if (frameReadyRef.current) send();
  }, [onMap]);
  useEffect(() => {
    if (frameReadyRef.current) sendMode();
  }, [heat, placing, listKind, editing, moveMode, spotId, panel]);

  if (!allowSunwayMap) {
    return (
      <div className="rounded-lg border border-inset bg-surface px-6 py-16 text-center space-y-4">
        <div className="mx-auto h-11 w-11 rounded-lg border border-inset bg-subtle flex items-center justify-center">
          <MapIcon className="h-5 w-5 text-ink-soft" aria-hidden="true" />
        </div>
        <div className="max-w-md mx-auto space-y-1.5">
          <h2 className="text-sm font-semibold text-ink">
            No 3D site map configured for this workspace
          </h2>
          <p className="text-xs text-ink-soft leading-relaxed">
            Site map packs are opt-in per installation. Use logical Topology to inspect core-to-edge
            LLDP/CDP links across your approved devices.
          </p>
        </div>
        {onOpenTopology && (
          <div className="pt-1">
            <button
              type="button"
              onClick={onOpenTopology}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink-hover transition-colors whitespace-nowrap"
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
          url: MAP_URL,
          reason: "Iframe document is inaccessible (blocked by preview sandbox/proxy rules)",
        });
        return;
      }

      // Capture runtime script/module/WebGL errors inside the embedded viewer
      win.addEventListener("error", (ev) => {
        setFailure({
          url: MAP_URL,
          reason: ev.message || "3D viewer runtime error (WebGL or ES module load failed)",
        });
      });
      win.addEventListener("unhandledrejection", (ev) => {
        const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || "Module/fetch error");
        setFailure({
          url: MAP_URL,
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
                url: MAP_URL,
                reason: "3D canvas did not initialize inside preview iframe",
              },
            );
          }
        } catch {
          // Cross-origin access denied after load
        }
      }, 2500);
    } catch {
      setFailure({
        url: MAP_URL,
        reason: "Blocked by iframe sandbox or cross-origin proxy rules",
      });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* In the same line as the buttons, so the map does not jump */}
        {note ? (
          <p role="status" className="text-xs text-ink-soft">{note}</p>
        ) : (
          <p className="text-xs text-ink-muted" title={onMap.missing.join("\n")}>
            {onMap.missing.length > 0 &&
              `${onMap.missing.length} switches are not on this map: no floor on record, or a building it does not have`}
          </p>
        )}
        {live && (
          <div className="flex flex-wrap gap-2">
            {[
              { label: "Wi-Fi coverage", Icon: Wifi, on: heat, set: () => setHeat(!heat) },
              ...(canEdit
                ? [{
                    label: editing ? "Done editing" : "Edit locations",
                    Icon: MapPin,
                    on: editing,
                    set: () => {
                      setEditing(!editing);
                      setChosen(undefined);
                      setSpotId(null);
                      setMoving(false);
                      setMoveMode(false);
                      setNote("");
                    },
                  }]
                : []),
            ].map(({ label, Icon, on, set }) => (
              <button
                key={label}
                type="button"
                aria-pressed={on}
                onClick={set}
                className={`${toolButton} ${on ? "border-ink bg-ink text-white hover:bg-ink-hover" : plainButton}`}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
                {label}
              </button>
            ))}
            {canEdit && editing && (
              <>
                <button type="button" disabled={!undo.length || action.busy} onClick={() => void stepBack(true)} className={`${toolButton} ${plainButton}`}>
                  <Undo2 className="h-3 w-3" aria-hidden="true" />
                  Undo
                </button>
                <button type="button" disabled={!redo.length || action.busy} onClick={() => void stepBack(false)} className={`${toolButton} ${plainButton}`}>
                  <Redo2 className="h-3 w-3" aria-hidden="true" />
                  Redo
                </button>
              </>
            )}
            {canEdit && (
              <>
                <a href="/api/map/export" download={`nodeus-site-${new Date().toLocaleDateString("en-CA")}.json`} className={`${toolButton} ${plainButton}`}>
                  <Download className="h-3 w-3" aria-hidden="true" />
                  Export
                </a>
                <button type="button" onClick={() => setImporting(true)} className={`${toolButton} ${plainButton}`}>
                  <Upload className="h-3 w-3" aria-hidden="true" />
                  Import
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {heat && !view && <p className="text-xs text-ink-soft">Open a floor to see its Wi-Fi coverage.</p>}
      <ActionError error={action.error} />
      {importing && (
        <ImportSite
          onClose={() => setImporting(false)}
          onImported={async () => {
            // The steps were made on the map as it was before
            setUndo([]);
            setRedo([]);
            await load();
          }}
        />
      )}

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
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-surface px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100/60 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
            <a
              href={MAP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors"
            >
              <span>Open 3D Map in New Tab</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}

      <div className="relative flex flex-col gap-3">
        {panel && (
          <aside
            aria-label="Places on the map"
            className={`w-full rounded-lg border border-hairline bg-surface p-5 nodeus-card-depth lg:absolute lg:right-3 lg:top-3 lg:z-10 lg:w-72 lg:overflow-y-auto ${
              heat ? "lg:max-h-[calc(100%-15rem)]" : "lg:max-h-[calc(100%-5rem)]"
            }`}
          >
            {spot ? (
              <SpotPanel
                key={spot.id}
                spot={spot}
                ap={known.aps.find((a) => a.id === spot.deviceId)}
                device={devices.find((d) => d.id === spot.deviceId)}
                spares={waiting}
                canOperate={canEdit}
                editing={editing}
                moving={moving}
                onMove={() => setMoving(!moving)}
                onReplaced={async () => {
                  setUndo([]);
                  setRedo([]);
                  await load();
                }}
                onRemove={() => {
                  setSpotId(null);
                  void edit({ before: spot, after: null });
                }}
                onOpenDevice={(id) => onSelectDevice?.(id)}
                onClose={() => {
                  setSpotId(null);
                  setMoving(false);
                }}
              />
            ) : (
              <PlacePanel
                place={view && `${view.name} · ${view.floor}`}
                tab={moveMode ? "move" : kind}
                onTab={(t) => {
                  setMoveMode(t === "move");
                  if (t !== "move") setKind(t);
                  setChosen(undefined);
                }}
                list={waiting}
                chosen={chosen}
                onChoose={(id) => setChosen(id === chosen ? undefined : id)}
              />
            )}
          </aside>
        )}
        <iframe
          ref={iframeRef}
          key={reloadNonce}
          src={MAP_URL}
          sandbox="allow-scripts allow-same-origin"
          title="Sunway Campus 3D Map"
          onLoad={handleIframeLoad}
          onError={() =>
            setFailure({
              url: MAP_URL,
              reason: "Iframe failed to load",
            })
          }
          className="w-full h-[calc(100svh-140px)] min-h-[600px] border border-strong rounded-lg bg-surface"
        />
      </div>
    </div>
  );
}
