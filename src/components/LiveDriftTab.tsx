import { useEffect, useState, type ReactNode } from "react";
import { apiJson } from "../lib/auth-client";
import type { SwitchDevice } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";
import type { NetboxState } from "../views/LiveRecordsView";
import { toSnapshot, type Backup, type Diff, type Version } from "../views/LiveConfigsView";
import { useAppInfo } from "./AppContext";
import { ConfigDiffViewer } from "./ConfigDiffViewer";

/** Live "Config & Drift": only what NetBox and the backup service really answered. */
export function LiveDriftTab({ device }: { device: SwitchDevice }) {
  const { canOperate } = useAppInfo();
  return (
    <div className="space-y-5">
      <Card title="NetBox record">
        <Records device={device} />
      </Card>
      <Card title="Latest config backup">
        {canOperate ? <Config device={device} /> : <Note>Your role cannot see config backups.</Note>}
      </Card>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-[#d7d7db] bg-white p-4 space-y-3">
      <h3 className="text-sm font-semibold text-[#21201e]">{title}</h3>
      {children}
    </section>
  );
}

function Note({ children, bad }: { children: ReactNode; bad?: boolean }) {
  return (
    <p role={bad ? "alert" : undefined} className={`text-xs ${bad ? "text-[#b91c1c]" : "text-[#54514b]"}`}>
      {children}
    </p>
  );
}

function Records({ device }: { device: SwitchDevice }) {
  const [state, setState] = useState<NetboxState | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    apiJson<NetboxState>("/api/netbox").then(setState, (e: Error) => setError(e.message));
  }, []);

  if (error) return <Note bad>{error}</Note>;
  if (!state) return <Note>Loading...</Note>;
  if (!state.configured) return <Note>NetBox is not connected.</Note>;
  const found = state.differences.filter((d) => d.deviceId === device.id);
  return (
    <>
      {state.error && <Note bad>{state.error}</Note>}
      {found.map((d) => (
        <Note key={d.id}>
          <span className="font-semibold">{d.title}.</span> NetBox: <span className="font-mono">{d.recorded}</span>. Switch:{" "}
          <span className="font-mono">{d.found}</span>.
        </Note>
      ))}
      {found.length === 0 && (
        <Note>
          {!state.at
            ? "Not compared yet."
            : state.error
              ? "The last comparison failed."
              : !device.ssh.lastRoutinePollAt
                ? "Nothing to compare: this switch has not been read over SSH yet."
                : `No difference found, compared ${formatRelativeTime(state.at)} (name, serial, model, address).`}
        </Note>
      )}
    </>
  );
}

type ConfigState =
  | { note: string; bad?: boolean }
  | { backup: Backup; versions: Version[]; diff: Diff };

async function loadConfig(name: string): Promise<ConfigState> {
  const list = await apiJson<{ configured: boolean; backups: Backup[] }>("/api/configs");
  if (!list.configured) return { note: "Config history is off." };
  const backup = list.backups.find((b) => b.name === name);
  if (!backup) return { note: "The backup service has no backup of this switch." };
  const path = `/api/configs/${encodeURIComponent(name)}`;
  const { versions } = await apiJson<{ versions: Version[] }>(path);
  if (!versions.length) {
    return backup.status === "success" || backup.status === "never"
      ? { note: "Not backed up yet." }
      : { note: "The last backup failed. No config is stored.", bad: true };
  }
  const diff = await apiJson<Diff>(`${path}/diff?from=${versions[1]?.oid ?? ""}&to=${versions[0].oid}`);
  return { backup, versions, diff };
}

function Config({ device }: { device: SwitchDevice }) {
  const [state, setState] = useState<ConfigState>({ note: "Loading..." });
  useEffect(() => {
    loadConfig(device.hostname).then(setState, (e: Error) => setState({ note: e.message, bad: true }));
  }, [device.hostname]);

  if ("note" in state) return <Note bad={state.bad}>{state.note}</Note>;
  const { backup, versions, diff } = state;
  return (
    <>
      {backup.status !== "success" && backup.status !== "never" && (
        <Note bad>The last backup failed. This is an older config.</Note>
      )}
      {versions.length === 1 && <Note>Only one version is stored, so there is nothing to compare.</Note>}
      <ConfigDiffViewer
        snapshot={toSnapshot(device, device.hostname, diff, versions[1]?.oid ?? "", versions[0].oid, versions)}
      />
    </>
  );
}
