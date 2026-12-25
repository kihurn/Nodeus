import { useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { ActionError, useAction } from "../hooks/useAction";
import { apiJson } from "../lib/auth-client";
import type { AccessPoint, MapSpot, SpotKind, Unplaced } from "../services/campusMap";
import type { EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";
import { StatusLabel } from "./StatusLabel";

const plain =
  "rounded-md border border-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-inset disabled:opacity-50";
const dark = "rounded-md bg-ink px-2.5 py-1 text-xs font-medium text-white hover:bg-ink-hover disabled:opacity-50";
const field = "mt-1 w-full rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink";

/** Rows drawn at once: there can be hundreds of access points */
const SHOWN = 60;

function DeviceList({ list, chosen, onChoose }: { list: Unplaced[]; chosen?: string; onChoose: (id: string) => void }) {
  const [search, setSearch] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const q = search.trim().toLowerCase();
  const found = list.filter((d) => (everywhere || d.here) && `${d.name} ${d.detail}`.toLowerCase().includes(q));
  return (
    <div className="space-y-2">
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Name, MAC or IP..."
        aria-label="Search devices to place"
        className={field}
      />
      <label className="flex items-center gap-2 text-xs text-ink-soft">
        <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} className="accent-ink" />
        Also those recorded elsewhere
      </label>
      {found.length === 0 && <p className="text-xs text-ink-muted">Nothing left to place{everywhere ? "" : " on this floor"}.</p>}
      <ul className="max-h-72 overflow-y-auto divide-y divide-hairline/60">
        {found.slice(0, SHOWN).map((d) => (
          <li key={d.id}>
            <button
              type="button"
              aria-pressed={d.id === chosen}
              onClick={() => onChoose(d.id)}
              className={`w-full px-2 py-1.5 text-left ${d.id === chosen ? "bg-ink text-white" : "hover:bg-inset"}`}
            >
              <span className="block truncate font-mono text-xs font-medium" title={d.name}>{d.name}</span>
              <span className={`block truncate font-mono text-[11px] font-medium ${d.id === chosen ? "text-hairline" : "text-ink-muted"}`}>
                {d.detail}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {found.length > SHOWN && <p className="text-[11px] text-ink-muted">{found.length - SHOWN} more. Search to find them.</p>}
    </div>
  );
}

/** The devices that are not on the map yet. Choose one, then click the plan. */
export function PlacePanel({
  place,
  kind,
  onKind,
  list,
  chosen,
  onChoose,
  onImported,
}: {
  /** "University Building (NUB) · 3" or null while no floor is open */
  place: string | null;
  kind: SpotKind;
  onKind: (kind: SpotKind) => void;
  list: Unplaced[];
  chosen?: string;
  onChoose: (id: string) => void;
  onImported: () => Promise<void>;
}) {
  const action = useAction();
  const [note, setNote] = useState("");
  const load = (file: File) =>
    action.run(async () => {
      let aps: unknown;
      try {
        aps = (JSON.parse(await file.text()) as { aps?: unknown }).aps;
      } catch {
        throw new Error("This file is not a list (JSON).");
      }
      const r = await apiJson<{ added: number; known: number; problems: string[] }>("/api/map/aps", { method: "POST", body: { aps } });
      setNote(`${r.added} added, ${r.known} brought up to date.${r.problems.length ? ` ${r.problems.length} refused.` : ""}`);
      await onImported();
    });
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-ink">{place ?? "Edit locations"}</h3>
      <div role="group" aria-label="What to place" className="flex w-fit rounded-md border border-strong bg-inset p-0.5">
        {(["switch", "ap"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => onKind(k)}
            className={`rounded px-2 py-0.5 text-xs font-medium ${kind === k ? "bg-surface text-ink shadow-sm" : "text-ink-soft hover:text-ink"}`}
          >
            {k === "ap" ? "Access points" : "Switches"}
          </button>
        ))}
      </div>
      {place ? (
        <>
          <p className="text-xs text-ink-soft">
            {chosen ? "Now click the plan. It snaps to the grid; hold Alt for the exact place. Esc cancels." : "Choose a device, then click the plan. Click a marker to move or remove it."}
          </p>
          <DeviceList key={kind} list={list} chosen={chosen} onChoose={onChoose} />
        </>
      ) : (
        <p className="text-xs text-ink-soft">Click a building on the map, then a floor.</p>
      )}
      {kind === "ap" && (
        <label className="block border-t border-hairline pt-3 text-[11px] font-medium text-ink-soft">
          Load an access point list
          <input
            type="file"
            accept=".json,application/json"
            disabled={action.busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void load(file);
            }}
            className="mt-1 block w-full text-xs"
          />
        </label>
      )}
      {note && <p role="status" className="text-xs text-ink-soft">{note}</p>}
      <ActionError error={action.error} />
    </div>
  );
}

/** One place on the map: what is in it now, what was in it before, and swapping it. */
export function SpotPanel({
  spot,
  ap,
  device,
  spares,
  canOperate,
  editing,
  moving,
  onMove,
  onChanged,
  onOpenDevice,
  onClose,
}: {
  spot: MapSpot;
  ap?: AccessPoint;
  device?: SwitchDevice;
  /** Devices of this kind that are not on the map */
  spares: Unplaced[];
  canOperate: boolean;
  /** Spots hardly ever change: moving and removing one is only offered while editing locations */
  editing: boolean;
  moving: boolean;
  onMove: () => void;
  onChanged: () => Promise<void>;
  onOpenDevice: (id: string) => void;
  onClose: () => void;
}) {
  const action = useAction();
  const [step, setStep] = useState<"" | "replace" | "remove">("");
  const [fromList, setFromList] = useState(spot.kind === "switch");
  const [keepOld, setKeepOld] = useState(false);
  const [history, setHistory] = useState<Array<{ at: string; by: string | null; change: string }>>([]);
  const isAp = spot.kind === "ap";
  const word = isAp ? "access point" : "switch";
  useEffect(() => {
    let gone = false;
    void apiJson<{ history: typeof history }>(`/api/map/spots/${spot.id}/history`).then(
      (r) => !gone && setHistory(r.history),
      () => undefined, // the panel is still useful without it
    );
    return () => {
      gone = true;
    };
  }, [spot.id, spot.deviceId, spot.x, spot.y]);

  const fill = async (body: Record<string, unknown>) => {
    const ok = await action.run(async () => {
      await apiJson(`/api/map/spots/${spot.id}/device`, { method: "POST", body: { ...body, keepOld } });
      await onChanged();
    });
    if (!ok) return;
    setStep("");
    setKeepOld(false);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void fill(Object.fromEntries(new FormData(e.currentTarget)));
  };
  const rows: Array<[string, string]> = ap
    ? [["MAC", ap.mac], ["IP", ap.ip ?? "not known"], ["Switch", ap.switchName ?? "not known"]]
    : device
      ? [["IP", device.ip], ["Model", `${device.vendor} ${device.model}`.trim()]]
      : [];

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 break-words font-mono text-sm font-semibold text-ink">{ap?.name ?? device?.hostname ?? spot.label}</h3>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-md border border-hairline p-1 text-ink-soft hover:bg-inset">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {spot.deviceId ? (
        <StatusLabel status={(ap?.status ?? device?.effectiveStatus ?? "unknown") as EffectiveDeviceStatus} />
      ) : (
        <p className="text-xs text-ink-soft">Empty: the {word} that was here is no longer in Nodeus.</p>
      )}
      <dl className="space-y-1 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-2">
            <dt className="w-14 shrink-0 text-ink-muted">{k}</dt>
            <dd className="min-w-0 break-words font-mono text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      {device && (
        <button type="button" onClick={() => onOpenDevice(device.id)} className={plain}>Open details</button>
      )}

      {canOperate && step === "" && (
        <div className="space-y-2 border-t border-hairline pt-3">
          <button type="button" onClick={() => setStep("replace")} className={dark}>
            {spot.deviceId ? `Replace ${word}` : `Put ${isAp ? "an access point" : "a switch"} here`}
          </button>
          {editing && <div className="flex gap-2">
            <button type="button" onClick={onMove} aria-pressed={moving} className={plain}>{moving ? "Click the new place…" : "Move spot"}</button>
            <button type="button" onClick={() => setStep("remove")} className={plain}>Remove spot</button>
          </div>}
        </div>
      )}
      {step === "remove" && (
        <div className="space-y-2 border-t border-hairline pt-3">
          <p className="text-xs text-ink">Remove this spot and its history? The {word} stays in Nodeus, not on the map.</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await apiJson(`/api/map/spots/${spot.id}`, { method: "DELETE" });
                  onClose();
                  await onChanged();
                })
              }
              className="rounded-md bg-down px-2.5 py-1 text-xs font-medium text-white hover:bg-down-ink disabled:opacity-50"
            >
              Remove
            </button>
            <button type="button" onClick={() => setStep("")} className={plain}>Keep</button>
          </div>
        </div>
      )}
      {step === "replace" && (
        <div className="space-y-3 border-t border-hairline pt-3">
          {isAp && (
            <div className="flex gap-3 text-xs text-ink">
              {[false, true].map((v) => (
                <label key={String(v)} className="flex items-center gap-1.5">
                  <input type="radio" name="source" checked={fromList === v} onChange={() => setFromList(v)} className="accent-ink" />
                  {v ? "From the list" : "New one"}
                </label>
              ))}
            </div>
          )}
          {isAp && spot.deviceId && (
            <label className="flex items-center gap-2 text-xs text-ink">
              <input type="checkbox" checked={keepOld} onChange={(e) => setKeepOld(e.target.checked)} className="accent-ink" />
              Keep the old one as a spare
            </label>
          )}
          {fromList ? (
            <DeviceList list={spares} onChoose={(deviceId) => void fill({ deviceId })} />
          ) : (
            <form onSubmit={submit} className="space-y-2 text-[11px] font-medium text-ink-soft">
              <label className="block">MAC address, from its label<input name="mac" required autoFocus autoComplete="off" className={`${field} font-mono`} /></label>
              <label className="block">IP address, if known<input name="ip" autoComplete="off" className={`${field} font-mono`} /></label>
              <label className="block">Name<input name="name" defaultValue={ap?.name ?? spot.label} className={`${field} font-mono`} /></label>
              <button type="submit" disabled={action.busy} className={dark}>{spot.deviceId ? "Replace" : "Put here"}</button>
            </form>
          )}
          <button type="button" onClick={() => setStep("")} className={plain}>Cancel</button>
        </div>
      )}
      <ActionError error={action.error} />

      {history.length > 0 && (
        <div className="border-t border-hairline pt-3">
          <h4 className="text-xs font-semibold text-ink">History</h4>
          <ol className="mt-1 max-h-48 space-y-1.5 overflow-y-auto text-[11px] font-medium text-ink-muted">
            {history.map((h, i) => (
              <li key={i}>
                <span className="block break-words text-ink">{h.change}</span>
                {formatRelativeTime(h.at)}{h.by ? ` · ${h.by}` : ""}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
