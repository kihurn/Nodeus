import { useState } from "react";
import { Check, CheckCircle2, Copy, Lock } from "lucide-react";
import type { SwitchConfigSnapshot } from "../types/nodeus";
import { formatClock, formatRelativeTime } from "../utils/time";

interface ConfigDiffViewerProps {
  snapshot: SwitchConfigSnapshot;
  onOpenProposeModal?: () => void;
}

export function ConfigDiffViewer({ snapshot, onOpenProposeModal }: ConfigDiffViewerProps) {
  const [mode, setMode] = useState<"diff" | "full">("diff");
  const [copied, setCopied] = useState(false);

  const nowMs = Date.now();

  const handleCopyFull = () => {
    void navigator.clipboard?.writeText(snapshot.currentSnapshot.join("\n"));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const sideBySideRows: Array<{
    prevNum?: number;
    prevText: string;
    prevKind: "context" | "removed" | "empty";
    currNum?: number;
    currText: string;
    currKind: "context" | "added" | "empty";
  }> = [];

  for (let i = 0; i < snapshot.diffLines.length; i += 1) {
    const cur = snapshot.diffLines[i];
    const next = snapshot.diffLines[i + 1];

    if (cur.kind === "context") {
      sideBySideRows.push({
        prevNum: cur.lineNumberPrev,
        prevText: cur.text,
        prevKind: "context",
        currNum: cur.lineNumberCurr,
        currText: cur.text,
        currKind: "context",
      });
    } else if (cur.kind === "removed" && next?.kind === "added") {
      sideBySideRows.push({
        prevNum: cur.lineNumberPrev,
        prevText: cur.text,
        prevKind: "removed",
        currNum: next.lineNumberCurr,
        currText: next.text,
        currKind: "added",
      });
      i += 1;
    } else if (cur.kind === "removed") {
      sideBySideRows.push({
        prevNum: cur.lineNumberPrev,
        prevText: cur.text,
        prevKind: "removed",
        currText: "",
        currKind: "empty",
      });
    } else {
      sideBySideRows.push({
        prevText: "",
        prevKind: "empty",
        currNum: cur.lineNumberCurr,
        currText: cur.text,
        currKind: "added",
      });
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#54514b]">
          <span className="font-mono">
            SHA <span className="text-[#0e0e10] font-semibold">{snapshot.sha256Short}</span>
          </span>
          <span className="text-[#c4c4ca]">·</span>
          <span>
            Polled <span className="font-mono text-[#0e0e10]">{formatRelativeTime(snapshot.collectedAt, nowMs)}</span>
          </span>
          <span className="text-[#c4c4ca]">·</span>
          <span>
            Changed <span className="font-mono text-[#0e0e10]">{formatRelativeTime(snapshot.lastChangedAt, nowMs)}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-[#d7d7db] bg-[#e9e9eb] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode("diff")}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                mode === "diff"
                  ? "bg-[#ffffff] text-[#0e0e10] shadow-2xs"
                  : "text-[#54514b] hover:text-[#0e0e10]"
              }`}
            >
              Diff ({snapshot.changedLinesCount})
            </button>
            <button
              type="button"
              onClick={() => setMode("full")}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                mode === "full"
                  ? "bg-[#ffffff] text-[#0e0e10] shadow-2xs"
                  : "text-[#54514b] hover:text-[#0e0e10]"
              }`}
            >
              Full Config
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyFull}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>

          {onOpenProposeModal && (
            <button
              type="button"
              onClick={onOpenProposeModal}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a2e] transition-colors whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5 text-white" aria-hidden="true" />
              <span>Preview Change</span>
            </button>
          )}
        </div>
      </div>

      {mode === "diff" ? (
        <div className="rounded-md border border-[#d7d7db] bg-[#ffffff] overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2 border-b border-[#d7d7db] bg-[#e9e9eb]/70 text-[11px] font-mono text-[#54514b]">
            <div className="px-3 py-1.5 lg:border-r border-[#d7d7db] flex items-center justify-between">
              <span>Baseline ({snapshot.baselineTag})</span>
              <span className="text-red-700">− removed</span>
            </div>
            <div className="px-3 py-1.5 flex items-center justify-between border-t lg:border-t-0 border-[#d7d7db]">
              <span>Current ({snapshot.sha256Short})</span>
              <span className="text-emerald-700">+ added</span>
            </div>
          </div>

          {snapshot.baselineTag === "—" ? (
            <p className="px-6 py-12 text-center text-xs text-[#54514b]">
              No earlier version selected, so there is nothing to compare.
            </p>
          ) : sideBySideRows.some((r) => r.prevKind === "removed" || r.currKind === "added") ? (
            <div className="overflow-x-auto">
              <div className="divide-y divide-[#d7d7db]/60 font-mono text-[11px] leading-relaxed">
                {sideBySideRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-2">
                  <div
                    className={`flex items-stretch border-r border-[#d7d7db] ${
                      row.prevKind === "removed"
                        ? "bg-red-50/80 text-red-900"
                        : row.prevKind === "empty"
                          ? "bg-[#e9e9eb]/45 text-[#c4c4ca]"
                          : "bg-[#ffffff] text-[#0e0e10]"
                    }`}
                  >
                    <span className="w-9 shrink-0 select-none border-r border-[#d7d7db]/60 px-1.5 py-1 text-right text-[10px] text-[#6e6a62] tabular-nums">
                      {row.prevNum ?? ""}
                    </span>
                    <span className="w-5 shrink-0 select-none px-1 py-1 text-center font-semibold">
                      {row.prevKind === "removed" ? "−" : ""}
                    </span>
                    <span className="min-w-0 py-1 pr-3 whitespace-pre-wrap break-all">{row.prevText || " "}</span>
                  </div>

                  <div
                    className={`flex items-stretch ${
                      row.currKind === "added"
                        ? "bg-emerald-50/80 text-emerald-950"
                        : row.currKind === "empty"
                          ? "bg-[#e9e9eb]/45 text-[#c4c4ca]"
                          : "bg-[#ffffff] text-[#0e0e10]"
                    }`}
                  >
                    <span className="w-9 shrink-0 select-none border-r border-[#d7d7db]/60 px-1.5 py-1 text-right text-[10px] text-[#6e6a62] tabular-nums">
                      {row.currNum ?? ""}
                    </span>
                    <span className="w-5 shrink-0 select-none px-1 py-1 text-center font-semibold">
                      {row.currKind === "added" ? "+" : ""}
                    </span>
                    <span className="min-w-0 py-1 pr-3 whitespace-pre-wrap break-all">{row.currText || " "}</span>
                  </div>
                </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <CheckCircle2 className="h-6 w-6 text-[#059669]" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#0e0e10]">
                No configuration changes between selected snapshots
              </p>
              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[11px] text-[#6e6a62]">
                <span title={snapshot.lastChangedAt}>
                  Baseline ({snapshot.baselineTag}): {formatRelativeTime(snapshot.lastChangedAt, nowMs)} · {formatClock(snapshot.lastChangedAt).slice(0, 5)} local
                </span>
                <span className="text-[#c4c4ca]">·</span>
                <span title={snapshot.collectedAt}>
                  Current ({snapshot.sha256Short}): {formatRelativeTime(snapshot.collectedAt, nowMs)} · {formatClock(snapshot.collectedAt).slice(0, 5)} local
                </span>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-md border border-[#d7d7db] bg-[#e9e9eb]/50 overflow-hidden">
          <div className="border-b border-[#d7d7db] bg-[#ffffff] px-3.5 py-2 flex items-center justify-between text-[11px] font-mono text-[#54514b]">
            <span>{snapshot.hostname}# display current-configuration</span>
            <span>{snapshot.currentSnapshot.length} lines</span>
          </div>
          <div className="p-3 overflow-x-auto font-mono text-[11px] leading-relaxed text-[#0e0e10]">
            {snapshot.currentSnapshot.map((line, idx) => (
              <div key={idx} className="flex">
                <span className="w-8 shrink-0 select-none text-right pr-3 text-[#6e6a62] tabular-nums">
                  {idx + 1}
                </span>
                <span className="whitespace-pre">{line}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
