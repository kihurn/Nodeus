import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Loader2, Radar } from "lucide-react";
import { useAppInfo } from "../components/AppContext";
import { ActionError, useAction } from "../hooks/useAction";
import { apiJson } from "../lib/auth-client";
import { formatRelativeTime } from "../utils/time";

type State = "switch" | "ap" | "found" | "reserved" | "answered" | "quiet";
interface Entry {
  ip: string;
  state: State;
  name?: string;
  id?: string;
  by?: string | null;
  at?: string;
}
interface Addresses {
  ranges: Array<{ range: string; canCheck: boolean }>;
  entries: Entry[];
  canPing: boolean;
}

const LOOK: Record<State | "unchecked", { label: string; cell: string }> = {
  switch: { label: "Switch", cell: "bg-ink text-white border-ink" },
  ap: { label: "Access point", cell: "bg-ink-muted text-white border-ink-muted" },
  found: { label: "Found by a scan, not approved yet", cell: "bg-warn-soft text-warn-ink border-warn" },
  answered: { label: "In use by something unknown", cell: "bg-warn-soft text-warn-ink border-warn" },
  reserved: { label: "Reserved", cell: "bg-gold text-ink border-gold" },
  quiet: { label: "Free: no answer to a ping", cell: "bg-surface text-up-ink border-up" },
  unchecked: { label: "No device on record, not pinged yet", cell: "bg-surface text-ink-soft border-hairline" },
};
const isFree = (e: Entry | undefined) => !e || e.state === "quiet";
const plain = "rounded-md border border-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-inset disabled:opacity-50";
const dark = "inline-flex items-center gap-1.5 rounded-md bg-ink px-2.5 py-1 text-xs font-medium text-white hover:bg-ink-hover disabled:opacity-50";

/** Which management addresses are taken, and which one to give the next switch or access point. */
export function AddressesView({
  onOpenDevice,
  onUseForSwitch,
}: {
  onOpenDevice: (id: string) => void;
  onUseForSwitch: (ip: string) => void;
}) {
  const { canOperate } = useAppInfo();
  const [data, setData] = useState<Addresses | null>(null);
  const [range, setRange] = useState("");
  const [ip, setIp] = useState("");
  const [note, setNote] = useState("");
  const loading = useAction();
  const action = useAction();
  const load = useCallback(async () => setData(await apiJson<Addresses>("/api/addresses")), []);
  useEffect(() => {
    void loading.run(load);
  }, [load]);

  const byIp = useMemo(() => new Map(data?.entries.map((e) => [e.ip, e])), [data]);
  const taken = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of data?.entries ?? []) {
      const r = e.ip.slice(0, e.ip.lastIndexOf("."));
      if (!isFree(e)) count.set(r, (count.get(r) ?? 0) + 1);
    }
    return count;
  }, [data]);

  if (!data) {
    return loading.error ? <ActionError error={loading.error} /> : <p className="text-xs text-ink-muted">Loading addresses…</p>;
  }
  const open = data.ranges.find((r) => r.range === range) ?? data.ranges[0];
  if (!open) {
    return <p className="rounded-lg border border-hairline bg-surface p-5 text-xs text-ink-soft">No subnets yet. Add them under Discovery first.</p>;
  }
  const all = Array.from({ length: 254 }, (_, i) => `${open.range}.${i + 1}`);
  // The first address is left out of the suggestion: it is usually the gateway
  const free = all.slice(1).filter((a) => isFree(byIp.get(a)));
  const next = free.find((a) => byIp.get(a)?.state === "quiet") ?? free[0];
  const picked = ip.startsWith(`${open.range}.`) ? ip : "";
  const entry = byIp.get(picked);
  const act = async (path: string, method: string, body?: object) => {
    setNote("");
    await action.run(async () => {
      const r = await apiJson<{ answered?: number; checked?: number }>(`/api/addresses/${path}`, { method, body });
      if (r.checked) setNote(`${r.answered} of ${r.checked} answered.`);
      await load();
    });
  };
  const reserve = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void act("reservations", "POST", { ip: picked, label: new FormData(e.currentTarget).get("label") });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_17rem] lg:items-start">
      <nav aria-label="Address ranges" className="max-h-[70svh] overflow-y-auto rounded-lg border border-hairline bg-surface p-2 nodeus-card-depth">
        {data.ranges.map((r) => (
          <button
            key={r.range}
            type="button"
            aria-current={r === open || undefined}
            onClick={() => {
              setRange(r.range);
              setIp("");
              setNote("");
            }}
            className={`flex w-full items-baseline justify-between gap-2 rounded-md px-3 py-2 text-left ${r === open ? "bg-ink text-white" : "hover:bg-inset"}`}
          >
            <span className="font-mono text-xs font-medium">{r.range}.0/24</span>
            <span className={`text-[11px] font-medium tabular-nums ${r === open ? "text-hairline" : "text-ink-muted"}`}>
              {254 - (taken.get(r.range) ?? 0)} free
            </span>
          </button>
        ))}
      </nav>

      <section className="rounded-lg border border-hairline bg-surface p-5 nodeus-card-depth">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-mono text-sm font-semibold text-ink">{open.range}.0/24</h2>
          {canOperate && (
            <button
              type="button"
              disabled={action.busy || !data.canPing || !open.canCheck}
              onClick={() => void act("check", "POST", { range: open.range })}
              className={dark}
            >
              {action.busy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Radar className="h-3 w-3" aria-hidden="true" />}
              Ping this range
            </button>
          )}
        </div>
        <p role="status" className="mt-1 text-xs text-ink-soft">
          {note ||
            (!open.canCheck
              ? "Outside the subnets of this site, so Nodeus does not ping it. Add it under Discovery to check it."
              : "Nodeus only knows its own devices. Ping the range before you use an address, to see what else is there.")}
        </p>
        <div className="mt-4 grid grid-cols-8 gap-1 sm:grid-cols-16">
          {all.map((a, i) => {
            const e = byIp.get(a);
            const look = LOOK[e?.state ?? "unchecked"];
            const words = `${a} · ${e?.name ? `${e.name} · ` : ""}${look.label}`;
            return (
              <button
                key={a}
                type="button"
                title={words}
                aria-label={words}
                aria-pressed={a === picked}
                onClick={() => setIp(a)}
                className={`h-7 rounded border text-[11px] font-medium tabular-nums ${look.cell} ${a === picked ? "outline-2 outline-offset-1 outline-ink" : ""}`}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] font-medium text-ink-soft">
          {(["switch", "ap", "reserved", "answered", "quiet", "unchecked"] as const).map((s) => (
            <li key={s} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-3 w-3 rounded-sm border ${LOOK[s].cell}`} />
              {LOOK[s].label}
            </li>
          ))}
        </ul>
      </section>

      <aside aria-label="Chosen address" className="space-y-3 rounded-lg border border-hairline bg-surface p-5 nodeus-card-depth">
        {picked ? (
          <>
            <h3 className="font-mono text-sm font-semibold text-ink">{picked}</h3>
            <p className="text-xs text-ink-soft">
              {LOOK[entry?.state ?? "unchecked"].label}
              {entry?.at && ` · ${formatRelativeTime(entry.at)}`}
            </p>
            {entry?.name && <p className="break-words font-mono text-xs text-ink">{entry.name}</p>}
            {entry?.by && <p className="text-[11px] font-medium text-ink-muted">by {entry.by}</p>}
            {entry?.state === "switch" && entry.id && (
              <button type="button" onClick={() => onOpenDevice(entry.id!)} className={plain}>Open details</button>
            )}
            {canOperate && (isFree(entry) || entry?.state === "reserved") && (
              <button type="button" onClick={() => onUseForSwitch(picked)} className={dark}>Use for a new switch</button>
            )}
            {canOperate && entry?.state === "reserved" && (
              <button type="button" disabled={action.busy} onClick={() => void act(`reservations/${picked}`, "DELETE")} className={`${plain} ml-2`}>
                Release
              </button>
            )}
            {canOperate && isFree(entry) && (
              <form key={picked} onSubmit={reserve} className="space-y-2 border-t border-hairline pt-3 text-[11px] font-medium text-ink-soft">
                <label className="block">
                  Reserve it for
                  <input
                    name="label"
                    required
                    maxLength={128}
                    autoComplete="off"
                    placeholder="Name of the switch or access point"
                    className="mt-1 w-full rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink"
                  />
                </label>
                <button type="submit" disabled={action.busy} className={plain}>Reserve</button>
              </form>
            )}
          </>
        ) : (
          <>
            <h3 className="text-sm font-semibold text-ink">Next free address</h3>
            {next ? (
              <button type="button" onClick={() => setIp(next)} className="font-mono text-lg font-semibold text-ink underline decoration-gold decoration-2 underline-offset-4">
                {next}
              </button>
            ) : (
              <p className="text-xs text-ink-soft">None left in this range.</p>
            )}
            <p className="text-xs text-ink-soft">Click it, or any number, to reserve it or use it for a new switch.</p>
          </>
        )}
        <ActionError error={action.error} />
      </aside>
    </div>
  );
}
