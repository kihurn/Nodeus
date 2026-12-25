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
      <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-[#0e0e10]">
              Config Backups
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-2.5 py-0.5 font-mono text-[11px] text-[#54514b]">
              <History className="h-3 w-3 text-[#059669]" aria-hidden="true" />
              1–6h SSH Snapshots
            </span>
          </div>
          <p className="text-xs text-[#6e6a62]">
            Running configurations captured via read-only SSH.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-3 py-2">
            <span className="text-[#6e6a62]">Tracked: </span>
            <span className="font-semibold text-[#0e0e10]">{snapshots.length}</span>
          </div>
          <div className="rounded-md border border-[#c4c4ca] bg-[#e9e9eb] px-3 py-2">
            <span className="text-[#b45309]">With Diffs: </span>
            <span className="font-semibold text-[#0e0e10]">{totalChangedSwitches}</span>
          </div>
        </div>
      </section>

      {/* Split Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-4 rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth overflow-hidden">
          <div className="border-b border-[#d7d7db] p-3.5 space-y-2.5 bg-[#f0f0f1]">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#6e6a62]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter device, IP, SHA..."
                aria-label="Filter config snapshots"
                className="w-full rounded-md border border-[#d7d7db] bg-[#ffffff] pl-8 pr-3 py-1.5 text-xs text-[#0e0e10] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-2 text-[#54514b] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={changedOnly}
                  onChange={(e) => setChangedOnly(e.target.checked)}
                  className="rounded border-[#c4c4ca] text-[#0e0e10] focus:ring-[#fcbd1c]"
                />
                <span>Only diffs ({totalChangedSwitches})</span>
              </label>
              <span className="font-mono text-[11px] text-[#6e6a62] tabular-nums">
                {filteredSnapshots.length}/{snapshots.length}
              </span>
            </div>
          </div>

          <div className="nodeus-stagger divide-y divide-[#d7d7db]/70 max-h-[620px] overflow-y-auto">
            {filteredSnapshots.length === 0 ? (
              <p className="p-4 text-xs text-[#6e6a62]">No matching snapshots found.</p>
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
                        ? "bg-[#e9e9eb] border-l-[#0e0e10]"
                        : "border-l-transparent hover:bg-[#e9e9eb]/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#0e0e10] truncate">
                        {snap.hostname}
                      </span>
                      {snap.changedLinesCount > 0 ? (
                        <span className="rounded border border-[#c4c4ca] bg-[#e9e9eb] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0e0e10] whitespace-nowrap">
                          {snap.changedLinesCount} diff
                        </span>
                      ) : (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#059669] whitespace-nowrap">
                          synced
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#6e6a62]">
                      <span className="truncate">
                        {snap.building} · {floorLabel(snap.floor)}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatRelativeTime(snap.lastChangedAt, nowMs)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#6e6a62]">
                      <span>{snap.ip}</span>
                      <span>sha:{snap.sha256Short}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="xl:col-span-8 rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth overflow-hidden">
          {activeSnapshot ? (
            <>
              <div className="border-b border-[#d7d7db] px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-[#f0f0f1]">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileCode2 className="h-4 w-4 text-[#d97706] shrink-0" aria-hidden="true" />
                    <h3 className="font-mono text-sm font-semibold text-[#0e0e10]">
                      {activeSnapshot.hostname}
                    </h3>
                    <span className="font-mono text-xs text-[#6e6a62]">
                      {activeSnapshot.ip}
                    </span>
                    <span className="rounded border border-[#d7d7db] bg-[#ffffff] px-1.5 py-0.5 font-mono text-[10px] text-[#54514b]">
                      {activeSnapshot.baselineTag}
                    </span>
                  </div>
                  <p className="text-xs text-[#6e6a62]">
                    {activeSnapshot.building} · {floorLabel(activeSnapshot.floor)} · {activeSnapshot.vendor} ({activeSnapshot.osVersion})
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onSelectDevice && (
                    <button
                      type="button"
                      onClick={() => onSelectDevice(activeSnapshot.deviceId)}
                      className="rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
                    >
                      Inspect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setProposeOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#0e0e10] bg-[#0e0e10] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a2e] transition-colors whitespace-nowrap"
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
            <div className="p-6 text-xs text-[#6e6a62]">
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
