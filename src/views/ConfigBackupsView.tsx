import { useEffect, useMemo, useState } from "react";
import { FileCode2, History, Lock, Search } from "lucide-react";
import { ConfigDiffViewer } from "../components/ConfigDiffViewer";
import { ProposeConfigModal } from "../components/ProposeConfigModal";
import type { SwitchConfigSnapshot } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";

interface ConfigBackupsViewProps {
  snapshots: SwitchConfigSnapshot[];
  onSelectDevice?: (deviceId: string) => void;
}

export function ConfigBackupsView({
  snapshots,
  onSelectDevice,
}: ConfigBackupsViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    snapshots[0]?.deviceId ?? "",
  );
  const [proposeOpen, setProposeOpen] = useState(false);

  const filteredSnapshots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshots.filter((snap) => {
      if (changedOnly && snap.changedLinesCount === 0) return false;
      if (!q) return true;
      return `${snap.hostname} ${snap.ip} ${snap.building} ${snap.baselineTag} ${snap.sha256Short}`
        .toLowerCase()
        .includes(q);
    });
  }, [snapshots, searchQuery, changedOnly]);

  useEffect(() => {
    if (!filteredSnapshots.length) return;
    if (!filteredSnapshots.some((s) => s.deviceId === selectedDeviceId)) {
      setSelectedDeviceId(filteredSnapshots[0].deviceId);
    }
  }, [filteredSnapshots, selectedDeviceId]);

  const activeSnapshot =
    filteredSnapshots.find((s) => s.deviceId === selectedDeviceId) ??
    filteredSnapshots[0] ??
    null;

  const totalChangedSwitches = snapshots.filter((s) => s.changedLinesCount > 0).length;
  const nowMs = Date.now();

  return (
    <div className="space-y-5">
      {/* Header Strip */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-slate-900">
              Config Backups &amp; Read-Only SSH Control
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] text-slate-700">
              <History className="h-3 w-3 text-emerald-600" aria-hidden="true" />
              1–6h SSH Inventory Snapshots
            </span>
          </div>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
            Running configurations captured via read-only SSH (<span className="font-mono">display current-configuration</span> / <span className="font-mono">show running-config</span>) without requiring Oxidized or external backup agents.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="text-slate-500">Tracked: </span>
            <span className="font-semibold text-slate-900">{snapshots.length} switches</span>
          </div>
          <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2">
            <span className="text-amber-800">With Diffs: </span>
            <span className="font-semibold text-amber-900">{totalChangedSwitches}</span>
          </div>
        </div>
      </section>

      {/* Split Layout: Left Switch Snapshot List, Right Side-by-Side Diff */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-4 rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="border-b border-slate-200 p-3.5 space-y-2.5 bg-slate-50/60">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter switch, IP, SHA..."
                aria-label="Filter config snapshots"
                className="w-full rounded-md border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={changedOnly}
                  onChange={(e) => setChangedOnly(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                <span>Only switches with diffs ({totalChangedSwitches})</span>
              </label>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {filteredSnapshots.length}/{snapshots.length}
              </span>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
            {filteredSnapshots.length === 0 ? (
              <p className="p-4 text-xs text-slate-500">No matching snapshots found.</p>
            ) : (
              filteredSnapshots.map((snap) => {
                const selected = activeSnapshot?.deviceId === snap.deviceId;
                return (
                  <button
                    key={snap.deviceId}
                    type="button"
                    onClick={() => setSelectedDeviceId(snap.deviceId)}
                    className={`w-full text-left px-4 py-3 transition-colors space-y-1 ${
                      selected ? "bg-slate-100/90" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900 truncate">
                        {snap.hostname}
                      </span>
                      {snap.changedLinesCount > 0 ? (
                        <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 whitespace-nowrap">
                          {snap.changedLinesCount} diff lines
                        </span>
                      ) : (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-700 whitespace-nowrap">
                          in sync
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="truncate">
                        {snap.building} · Level {snap.floor}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatRelativeTime(snap.lastChangedAt, nowMs)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400">
                      <span>{snap.ip}</span>
                      <span>sha:{snap.sha256Short}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="xl:col-span-8 rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          {activeSnapshot ? (
            <>
              <div className="border-b border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileCode2 className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                    <h3 className="font-mono text-sm font-semibold text-slate-900">
                      {activeSnapshot.hostname}
                    </h3>
                    <span className="font-mono text-xs text-slate-500">
                      {activeSnapshot.ip}
                    </span>
                    <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                      {activeSnapshot.baselineTag}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {activeSnapshot.building} · Level {activeSnapshot.floor} · {activeSnapshot.vendor} ({activeSnapshot.osVersion})
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onSelectDevice && (
                    <button
                      type="button"
                      onClick={() => onSelectDevice(activeSnapshot.deviceId)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Inspect Switch
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setProposeOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Propose Config Change (Phase 3 Locked)</span>
                  </button>
                </div>
              </div>

              <div className="p-5">
                <ConfigDiffViewer snapshot={activeSnapshot} />
              </div>
            </>
          ) : (
            <div className="p-6 text-xs text-slate-500">
              Select a switch snapshot to inspect its configuration diff.
            </div>
          )}
        </section>
      </div>

      {activeSnapshot && (
        <ProposeConfigModal
          open={proposeOpen}
          hostname={activeSnapshot.hostname}
          ip={activeSnapshot.ip}
          title={`Candidate Config Change — ${activeSnapshot.hostname}`}
          summary={
            activeSnapshot.proposedChange?.summary ??
            `Re-align ${activeSnapshot.hostname} running configuration to baseline ${activeSnapshot.baselineTag} with read-only validation.`
          }
          cliPreview={
            activeSnapshot.proposedChange?.cliPreview ?? [
              `! Baseline alignment preview for ${activeSnapshot.hostname}`,
              `system-view`,
              ` info-center loghost 10.10.99.10`,
              `return`,
              `save`,
            ]
          }
          rollbackPreview={
            activeSnapshot.proposedChange?.rollbackPreview ?? [
              `! Rollback to snapshot ${activeSnapshot.sha256Short}`,
              `rollback configuration to file flash:/nodeus-prev.cfg`,
            ]
          }
          onClose={() => setProposeOpen(false)}
        />
      )}
    </div>
  );
}
