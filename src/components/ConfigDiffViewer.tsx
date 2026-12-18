import { useState } from "react";
import { Check, Copy, Lock } from "lucide-react";
import type { SwitchConfigSnapshot } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";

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

  // Build aligned side-by-side rows from diffLines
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="font-mono text-slate-600">
            Snapshot{" "}
            <span className="text-slate-900 font-semibold">{snapshot.sha256Short}</span>
          </span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-600">
            SSH Inventory:{" "}
            <span className="font-mono text-slate-800">
              {formatRelativeTime(snapshot.collectedAt, nowMs)}
            </span>
          </span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-600">
            Last Changed:{" "}
            <span className="font-mono text-slate-800">
              {formatRelativeTime(snapshot.lastChangedAt, nowMs)}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode("diff")}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                mode === "diff"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Side-by-Side Diff ({snapshot.changedLinesCount})
            </button>
            <button
              type="button"
              onClick={() => setMode("full")}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                mode === "full"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Full Snapshot
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyFull}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#10b981]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>

          {onOpenProposeModal && (
            <button
              type="button"
              onClick={onOpenProposeModal}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>Propose Config Change (Phase 3 Locked)</span>
            </button>
          )}
        </div>
      </div>

      {mode === "diff" ? (
        <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2 border-b border-slate-200 bg-slate-50/90 text-[11px] font-mono text-slate-600">
            <div className="px-3 py-1.5 lg:border-r border-slate-200 flex items-center justify-between">
              <span>Previous Baseline ({snapshot.baselineTag})</span>
              <span className="text-red-600">− removed</span>
            </div>
            <div className="px-3 py-1.5 flex items-center justify-between border-t lg:border-t-0 border-slate-200">
              <span>Current Read-Only SSH ({snapshot.sha256Short})</span>
              <span className="text-emerald-700">+ added</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <div className="min-w-[680px] divide-y divide-slate-100 font-mono text-[11px] leading-relaxed">
              {sideBySideRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-2">
                  <div
                    className={`flex items-stretch border-r border-slate-200 ${
                      row.prevKind === "removed"
                        ? "bg-red-50/80 text-red-900"
                        : row.prevKind === "empty"
                          ? "bg-slate-50/60 text-slate-300"
                          : "bg-white text-slate-700"
                    }`}
                  >
                    <span className="w-9 shrink-0 select-none border-r border-slate-100 px-1.5 py-1 text-right text-[10px] text-slate-400 tabular-nums">
                      {row.prevNum ?? ""}
                    </span>
                    <span className="w-5 shrink-0 select-none px-1 py-1 text-center font-semibold">
                      {row.prevKind === "removed" ? "−" : ""}
                    </span>
                    <span className="py-1 pr-3 whitespace-pre">{row.prevText || " "}</span>
                  </div>

                  <div
                    className={`flex items-stretch ${
                      row.currKind === "added"
                        ? "bg-emerald-50/80 text-emerald-950"
                        : row.currKind === "empty"
                          ? "bg-slate-50/60 text-slate-300"
                          : "bg-white text-slate-700"
                    }`}
                  >
                    <span className="w-9 shrink-0 select-none border-r border-slate-100 px-1.5 py-1 text-right text-[10px] text-slate-400 tabular-nums">
                      {row.currNum ?? ""}
                    </span>
                    <span className="w-5 shrink-0 select-none px-1 py-1 text-center font-semibold">
                      {row.currKind === "added" ? "+" : ""}
                    </span>
                    <span className="py-1 pr-3 whitespace-pre">{row.currText || " "}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-md border border-slate-200 bg-slate-50/70 overflow-hidden">
          <div className="border-b border-slate-200 bg-white px-3.5 py-2 flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>{snapshot.hostname}# display current-configuration</span>
            <span>{snapshot.currentSnapshot.length} lines</span>
          </div>
          <div className="p-3 overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-800">
            {snapshot.currentSnapshot.map((line, idx) => (
              <div key={idx} className="flex">
                <span className="w-8 shrink-0 select-none text-right pr-3 text-slate-400 tabular-nums">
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
