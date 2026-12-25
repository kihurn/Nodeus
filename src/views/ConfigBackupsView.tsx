import { floorLabel } from "../utils/hostnameParser";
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
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(() => {
    const withDiffs = snapshots
      .filter(
        (s) =>
          s.changedLinesCount > 0 ||
          s.diffLines.some((line) => line.kind === "added" || line.kind === "removed"),
      )
      .sort((a, b) => Date.parse(b.lastChangedAt) - Date.parse(a.lastChangedAt));
    return withDiffs[0]?.deviceId ?? snapshots[0]?.deviceId ?? "";
  });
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
      <section className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-ink">
              Config Backups
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md border border-hairline bg-inset px-2.5 py-0.5 font-mono text-[11px] text-ink-soft">
              <History className="h-3 w-3 text-up" aria-hidden="true" />
              1–6h SSH Snapshots
            </span>
          </div>
          <p className="text-xs text-ink-muted">
            Running configurations captured via read-only SSH.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
          <div className="rounded-md border border-hairline bg-canvas px-3 py-2">
            <span className="text-ink-muted">Tracked: </span>
            <span className="font-semibold text-ink">{snapshots.length}</span>
          </div>
          <div className="rounded-md border border-strong bg-inset px-3 py-2">
            <span className="text-warn-ink">With Diffs: </span>
            <span className="font-semibold text-ink">{totalChangedSwitches}</span>
          </div>
        </div>
      </section>

      {/* Split Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-4 rounded-lg border border-hairline bg-surface nodeus-card-depth overflow-hidden">
          <div className="border-b border-hairline p-3.5 space-y-2.5 bg-canvas">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ink-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter device, IP, SHA..."
                aria-label="Filter config snapshots"
                className="w-full rounded-md border border-hairline bg-surface pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-strong focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-2 text-ink-soft cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={changedOnly}
                  onChange={(e) => setChangedOnly(e.target.checked)}
                  className="rounded border-strong text-ink focus:ring-gold"
                />
                <span>Only diffs ({totalChangedSwitches})</span>
              </label>
              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                {filteredSnapshots.length}/{snapshots.length}
              </span>
            </div>
          </div>

          <div className="nodeus-stagger divide-y divide-hairline/70 max-h-[620px] overflow-y-auto">
            {filteredSnapshots.length === 0 ? (
              <p className="p-4 text-xs text-ink-muted">No matching snapshots found.</p>
            ) : (
              filteredSnapshots.map((snap) => {
                const selected = activeSnapshot?.deviceId === snap.deviceId;
                return (
                  <button
                    key={snap.deviceId}
                    type="button"
                    onClick={() => setSelectedDeviceId(snap.deviceId)}
                    className={`w-full text-left px-4 py-3 transition-colors space-y-1 border-l-2 ${
                      selected
                        ? "bg-inset border-l-ink"
                        : "border-l-transparent hover:bg-inset/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-ink truncate">
                        {snap.hostname}
                      </span>
                      {snap.changedLinesCount > 0 ? (
                        <span className="rounded border border-strong bg-inset px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink whitespace-nowrap">
                          {snap.changedLinesCount} diff
                        </span>
                      ) : (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-up whitespace-nowrap">
                          synced
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                      <span className="truncate">
                        {snap.building} · {floorLabel(snap.floor)}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatRelativeTime(snap.lastChangedAt, nowMs)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink-muted">
                      <span>{snap.ip}</span>
                      <span>sha:{snap.sha256Short}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="xl:col-span-8 rounded-lg border border-hairline bg-surface nodeus-card-depth overflow-hidden">
          {activeSnapshot ? (
            <>
              <div className="border-b border-hairline px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-canvas">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileCode2 className="h-4 w-4 text-warn shrink-0" aria-hidden="true" />
                    <h3 className="font-mono text-sm font-semibold text-ink">
                      {activeSnapshot.hostname}
                    </h3>
                    <span className="font-mono text-xs text-ink-muted">
                      {activeSnapshot.ip}
                    </span>
                    <span className="rounded border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                      {activeSnapshot.baselineTag}
                    </span>
                  </div>
                  <p className="text-xs text-ink-muted">
                    {activeSnapshot.building} · {floorLabel(activeSnapshot.floor)} · {activeSnapshot.vendor} ({activeSnapshot.osVersion})
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onSelectDevice && (
                    <button
                      type="button"
                      onClick={() => onSelectDevice(activeSnapshot.deviceId)}
                      className="rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-inset transition-colors whitespace-nowrap"
                    >
                      Inspect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setProposeOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preview Change</span>
                  </button>
                </div>
              </div>

              <div className="p-5">
                <ConfigDiffViewer snapshot={activeSnapshot} />
              </div>
            </>
          ) : (
            <div className="p-6 text-xs text-ink-muted">
              Select a snapshot to inspect its configuration diff.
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
