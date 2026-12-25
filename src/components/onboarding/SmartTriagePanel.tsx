import { floorShort } from "../../utils/hostnameParser";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronRight,
  Layers,
  RotateCcw,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { apiFetch } from "../../lib/auth-client";
import { formatRelativeTime } from "../../utils/time";

export interface ConfidenceSignalItem {
  key: string;
  label: string;
  passed: boolean;
  weight: number;
  detail: string;
}

export interface PersistentCandidateItem {
  id: string;
  scan_job_id: string | null;
  hostname: string;
  mgmt_ip: string;
  chassis_serial: string | null;
  vendor: string;
  model: string | null;
  role: string;
  building: string | null;
  floor: string | null;
  lldp_parent_ref: string | null;
  confidence_score: number;
  confidenceSignals: ConfidenceSignalItem[];
  dedup_match_id: string | null;
  dedup_reason: string | null;
  triage_status: "pending" | "auto_approved" | "approved" | "dismissed";
  batch_id: string | null;
  manual_notes: string | null;
  ssh_verified: number;
}

export interface DiscoveryBatchItem {
  id: string;
  scan_job_id: string | null;
  batch_type: "auto_approved" | "manual_approved";
  device_count: number;
  status: "committed" | "undone";
  approved_by: string | null;
  approved_at: string;
  undone_by: string | null;
  undone_at: string | null;
}

interface SmartTriagePanelProps {
  candidates: PersistentCandidateItem[];
  batches: DiscoveryBatchItem[];
  approvalPolicy: "auto_high_confidence" | "manual_all";
  isSandbox: boolean;
  isAdmin: boolean;
  onChangeApprovalPolicy: (policy: "auto_high_confidence" | "manual_all") => Promise<void>;
  onRefresh: () => Promise<void>;
}

function getSubnetPrefix(ip: string): string {
  const parts = ip.split(".");
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.0/24` : "other";
}

function getHostPrefix(hostname: string): string {
  const part = hostname.split(/[-_]/)[0];
  return part ? `${part}-*` : "other";
}

export function SmartTriagePanel({
  candidates,
  batches,
  approvalPolicy,
  isSandbox,
  isAdmin,
  onChangeApprovalPolicy,
  onRefresh,
}: SmartTriagePanelProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [drawerCandidate, setDrawerCandidate] = useState<PersistentCandidateItem | null>(null);
  const [groupMode, setGroupMode] = useState<"none" | "prefix" | "subnet">("none");
  const [bulkBuilding, setBulkBuilding] = useState("");
  const [bulkFloor, setBulkFloor] = useState("");
  const [bulkRole, setBulkRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; message: string } | null>(null);
  const [dryRunAccepted, setDryRunAccepted] = useState(false);

  const pending = useMemo(
    () => candidates.filter((c) => c.triage_status === "pending"),
    [candidates],
  );
  const highConfidence = useMemo(
    () =>
      pending.filter(
        (c) => c.confidence_score >= 90 && c.ssh_verified === 1 && !c.dedup_match_id,
      ),
    [pending],
  );
  const reviewQueue = useMemo(
    () =>
      pending.filter(
        (c) => !(c.confidence_score >= 90 && c.ssh_verified === 1 && !c.dedup_match_id),
      ),
    [pending],
  );

  const hasPriorBatch = batches.length > 0;
  const showDryRunCard = highConfidence.length > 0 && !hasPriorBatch && !dryRunAccepted;

  // J/K/A/D keyboard shortcuts — strictly disabled inside input/textarea/select
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (reviewQueue.length === 0) return;

      const idx = focusedId ? reviewQueue.findIndex((c) => c.id === focusedId) : -1;
      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        const nextIdx = Math.min(reviewQueue.length - 1, idx + 1);
        setFocusedId(reviewQueue[nextIdx]?.id ?? null);
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        const prevIdx = Math.max(0, idx <= 0 ? 0 : idx - 1);
        setFocusedId(reviewQueue[prevIdx]?.id ?? null);
      } else if ((e.key === "a" || e.key === "A") && focusedId && !isSandbox) {
        e.preventDefault();
        void handleApprove([focusedId], "manual_approved");
      } else if ((e.key === "d" || e.key === "D") && focusedId && !isSandbox) {
        e.preventDefault();
        void handleDismiss([focusedId]);
      } else if (e.key === "Escape") {
        setDrawerCandidate(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewQueue, focusedId, isSandbox]);

  const handleApprove = async (
    ids: string[],
    batchType: "auto_approved" | "manual_approved",
  ) => {
    if (ids.length === 0 || isSandbox) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/discovery/candidates/triage", {
        method: "POST",
        body: JSON.stringify({ action: "approve", candidateIds: ids, batchType }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(data.message || data.error || `Approval failed (HTTP ${res.status})`);
      }
      setSelectedIds(new Set());
      setDryRunAccepted(true);
      setFeedback({
        kind: "ok",
        message: `Approved ${ids.length} device${ids.length > 1 ? "s" : ""} into live inventory.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not approve devices.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async (
    ids: string[],
    ignoreRule?: { ruleType: "ip" | "hostname_prefix" | "chassis_serial"; pattern: string },
  ) => {
    if (ids.length === 0 || isSandbox) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/discovery/candidates/triage", {
        method: "POST",
        body: JSON.stringify({
          action: "dismiss",
          candidateIds: ids,
          ignoreRule,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(data.message || data.error || `Dismiss failed (HTTP ${res.status})`);
      }
      setSelectedIds(new Set());
      setDrawerCandidate(null);
      setFeedback({
        kind: "ok",
        message: ignoreRule
          ? `Dismissed ${ids.length} device(s) and saved ignore rule (${ignoreRule.pattern}).`
          : `Dismissed ${ids.length} candidate(s).`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not dismiss candidate.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleBulkTag = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0 || isSandbox) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/discovery/candidates/triage", {
        method: "POST",
        body: JSON.stringify({
          action: "update",
          candidateIds: ids,
          patch: {
            ...(bulkBuilding.trim() ? { building: bulkBuilding.trim() } : {}),
            ...(bulkFloor.trim() ? { floor: bulkFloor.trim() } : {}),
            ...(bulkRole.trim() ? { role: bulkRole.trim() } : {}),
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(data.message || data.error || `Update failed (HTTP ${res.status})`);
      }
      setFeedback({ kind: "ok", message: `Updated location/role on ${ids.length} device(s).` });
      await onRefresh();
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Bulk update failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUndoBatch = async (batchId: string) => {
    if (isSandbox) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/discovery/batches/${encodeURIComponent(batchId)}/undo`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        restoredCandidates?: number;
        keptInNetbox?: string[];
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || `Undo failed (HTTP ${res.status})`);
      }
      setFeedback({
        kind: "ok",
        message: `Batch undone. Restored ${data.restoredCandidates ?? 0} device(s) to Review Queue (manual notes preserved).${
          data.keptInNetbox?.length
            ? ` NetBox already listed ${data.keptInNetbox.join(", ")}, so the next sync adds them again unless you retire them there.`
            : ""
        }`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not undo batch.",
      });
    } finally {
      setBusy(false);
    }
  };

  const groupedReview = useMemo(() => {
    if (groupMode === "none") {
      return [{ label: "All Review Queue Candidates", items: reviewQueue }];
    }
    const map = new Map<string, PersistentCandidateItem[]>();
    for (const c of reviewQueue) {
      const key =
        groupMode === "prefix" ? getHostPrefix(c.hostname) : getSubnetPrefix(c.mgmt_ip);
      const list = map.get(key) ?? [];
      list.push(c);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
  }, [reviewQueue, groupMode]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`rounded-md border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${
            feedback.kind === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Policy Toggle + Dry-Run Confirmation Card on Scan #1 */}
      <div className="rounded-lg border border-[#e8e8ec] bg-[#fafafa] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-[#0e0e10]">Approval Governance Policy</p>
            <p className="text-[11px] text-[#52525b]">
              High confidence requires score &ge;90%, read-only SSH verification, and zero duplicate
              serial/IP conflicts.
              {!isAdmin && " Only an admin can change this policy."}
            </p>
          </div>
          <div className="inline-flex rounded-md border border-[#e8e8ec] bg-white p-0.5 text-[11px]">
            <button
              type="button"
              disabled={isSandbox || busy || !isAdmin}
              onClick={() => void onChangeApprovalPolicy("auto_high_confidence")}
              className={`disabled:cursor-not-allowed rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                approvalPolicy === "auto_high_confidence"
                  ? "bg-[#0e0e10] text-white"
                  : "text-[#52525b] hover:text-[#0e0e10]"
              }`}
            >
              Auto-approve &ge;90%
            </button>
            <button
              type="button"
              disabled={isSandbox || busy || !isAdmin}
              onClick={() => void onChangeApprovalPolicy("manual_all")}
              className={`disabled:cursor-not-allowed rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                approvalPolicy === "manual_all"
                  ? "bg-[#0e0e10] text-white"
                  : "text-[#52525b] hover:text-[#0e0e10]"
              }`}
            >
              Manual approval for every device
            </button>
          </div>
        </div>

        {showDryRunCard && (
          <div className="rounded-md border border-[#fcbd1c]/60 bg-[#fffbeb] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs text-[#78350f]">
              <p className="font-semibold">
                Dry-Run Preview (Scan #1):{" "}
                <span className="font-mono tabular-nums">{highConfidence.length}</span> match High
                Confidence (&ge;90%) &middot;{" "}
                <span className="font-mono tabular-nums">{reviewQueue.length}</span> need review
              </p>
              <p className="text-[11px]">
                Confirm before committing your first auto-approved batch. Every batch remains fully
                reversible with Undo Batch.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {approvalPolicy === "auto_high_confidence" && (
                <button
                  type="button"
                  disabled={isSandbox || busy}
                  onClick={() =>
                    void handleApprove(
                      highConfidence.map((c) => c.id),
                      "auto_approved",
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Commit {highConfidence.length} High-Confidence</span>
                </button>
              )}
              <button
                type="button"
                disabled={isSandbox || busy}
                onClick={() => setDryRunAccepted(true)}
                className="rounded-md border border-[#e8e8ec] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#fafafa]"
              >
                Review Individually
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Committed Batches / Undo History */}
      {batches.length > 0 && (
        <div className="rounded-lg border border-[#e8e8ec] bg-white p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#0e0e10]">
              Auto-Approved &amp; Manual Batches
            </h3>
            <span className="font-mono text-[10px] text-[#71717a] tabular-nums">
              {batches.length} recorded
            </span>
          </div>
          <div className="divide-y divide-[#e8e8ec]">
            {batches.slice(0, 6).map((b) => (
              <div
                key={b.id}
                className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-[#0e0e10]">
                    {b.id.slice(0, 8)}
                  </span>
                  <span className="text-[#52525b]">
                    {b.batch_type === "auto_approved" ? "Auto-approved" : "Manual"} &middot;{" "}
                    <span className="font-mono tabular-nums">{b.device_count}</span> device
                    {b.device_count !== 1 ? "s" : ""}
                  </span>
                  <span className="font-mono text-[10px] text-[#71717a]">
                    {formatRelativeTime(b.approved_at)}
                  </span>
                </div>
                {b.status === "committed" ? (
                  <button
                    type="button"
                    disabled={isSandbox || busy}
                    onClick={() => void handleUndoBatch(b.id)}
                    className="inline-flex items-center gap-1 rounded border border-[#e8e8ec] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0e0e10] hover:bg-[#fafafa] disabled:opacity-50"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Undo Batch</span>
                  </button>
                ) : (
                  <span className="font-mono text-[10px] text-[#71717a]">Undone</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* High Confidence Bucket */}
      <div className="rounded-lg border border-[#e8e8ec] bg-white p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-[#0e0e10]">
              High Confidence (&ge;90%)
            </h3>
            <span className="font-mono text-[11px] text-[#71717a] tabular-nums">
              {highConfidence.length}
            </span>
          </div>
          {highConfidence.length > 0 && (
            <button
              type="button"
              disabled={isSandbox || busy}
              onClick={() =>
                void handleApprove(
                  highConfidence.map((c) => c.id),
                  approvalPolicy === "auto_high_confidence" ? "auto_approved" : "manual_approved",
                )
              }
              className="rounded-md bg-[#0e0e10] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#27272a] disabled:opacity-50"
            >
              Approve Batch ({highConfidence.length})
            </button>
          )}
        </div>
        {highConfidence.length === 0 ? (
          <p className="text-xs text-[#71717a]">
            No high-confidence candidates awaiting batch approval.
          </p>
        ) : (
          <div className="divide-y divide-[#e8e8ec] border-t border-[#e8e8ec]">
            {highConfidence.map((c) => (
              <div
                key={c.id}
                className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setDrawerCandidate(c)}
                  className="flex items-center gap-2 text-left hover:text-[#0e0e10]"
                >
                  <span className="font-mono font-semibold text-[#0e0e10]">{c.hostname}</span>
                  <span className="font-mono text-[11px] text-[#71717a]">{c.mgmt_ip}</span>
                  <span className="text-[11px] text-[#52525b]">
                    {c.building || "—"} &middot; {floorShort(c.floor)}
                  </span>
                </button>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-emerald-700 tabular-nums">
                    {c.confidence_score}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrawerCandidate(c)}
                    className="text-[11px] text-[#52525b] hover:text-[#0e0e10] inline-flex items-center gap-0.5"
                  >
                    Signals <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Review Queue */}
      <div className="rounded-lg border border-[#e8e8ec] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#d97706]" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-[#0e0e10]">Review Queue</h3>
            <span className="font-mono text-[11px] text-[#71717a] tabular-nums">
              {reviewQueue.length}
            </span>
            <span className="hidden sm:inline font-mono text-[10px] text-[#71717a]">
              J/K Move &middot; A Approve &middot; D Dismiss
            </span>
          </div>
          <div className="inline-flex items-center gap-1 rounded-md border border-[#e8e8ec] bg-[#fafafa] p-0.5 text-[11px]">
            <Layers className="h-3 w-3 text-[#71717a] ml-1.5 mr-0.5" aria-hidden="true" />
            {(["none", "prefix", "subnet"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setGroupMode(mode)}
                className={`rounded px-2 py-0.5 font-medium capitalize transition-colors ${
                  groupMode === mode
                    ? "bg-[#0e0e10] text-white"
                    : "text-[#52525b] hover:text-[#0e0e10]"
                }`}
              >
                {mode === "none" ? "Flat" : mode}
              </button>
            ))}
          </div>
        </div>

        {/* Bulk location tagging bar */}
        {selectedIds.size > 0 && (
          <div className="rounded-md border border-[#e8e8ec] bg-[#fafafa] p-3 flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-semibold text-[#0e0e10] tabular-nums">
              {selectedIds.size} selected
            </span>
            <input
              type="text"
              value={bulkBuilding}
              onChange={(e) => setBulkBuilding(e.target.value)}
              placeholder="Building"
              className="rounded border border-[#e8e8ec] bg-white px-2 py-1 text-xs w-28"
            />
            <input
              type="text"
              value={bulkFloor}
              onChange={(e) => setBulkFloor(e.target.value)}
              placeholder="Floor"
              className="rounded border border-[#e8e8ec] bg-white px-2 py-1 text-xs w-20"
            />
            <input
              type="text"
              value={bulkRole}
              onChange={(e) => setBulkRole(e.target.value)}
              placeholder="Role (access/ap)"
              className="rounded border border-[#e8e8ec] bg-white px-2 py-1 text-xs w-28"
            />
            <button
              type="button"
              disabled={isSandbox || busy}
              onClick={() => void handleBulkTag()}
              className="rounded border border-[#e8e8ec] bg-white px-2.5 py-1 text-xs font-medium text-[#0e0e10] hover:bg-[#f4f4f5]"
            >
              Apply Tag
            </button>
            <button
              type="button"
              disabled={isSandbox || busy}
              onClick={() => void handleApprove(Array.from(selectedIds), "manual_approved")}
              className="rounded bg-[#0e0e10] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#27272a]"
            >
              Approve Selected
            </button>
            <button
              type="button"
              disabled={isSandbox || busy}
              onClick={() => void handleDismiss(Array.from(selectedIds))}
              className="rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {reviewQueue.length === 0 ? (
          <p className="text-xs text-[#71717a]">Review queue is empty.</p>
        ) : (
          <div className="space-y-3">
            {groupedReview.map((group) => (
              <div key={group.label} className="space-y-1">
                {groupMode !== "none" && (
                  <div className="flex items-center justify-between text-[11px] font-mono text-[#52525b] bg-[#fafafa] px-2.5 py-1 rounded border border-[#e8e8ec]">
                    <span>{group.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          for (const it of group.items) next.add(it.id);
                          return next;
                        })
                      }
                      className="text-[#0e0e10] hover:underline"
                    >
                      Select group ({group.items.length})
                    </button>
                  </div>
                )}
                <div className="divide-y divide-[#e8e8ec] border border-[#e8e8ec] rounded-md overflow-hidden">
                  {group.items.map((c) => {
                    const focused = focusedId === c.id;
                    return (
                      <div
                        key={c.id}
                        onClick={() => setFocusedId(c.id)}
                        className={`px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs transition-colors ${
                          focused ? "bg-[#fffbeb]/60" : "hover:bg-[#fafafa]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(c.id)}
                            onChange={() => toggleSelect(c.id)}
                            aria-label={`Select ${c.hostname}`}
                            className="rounded border-[#d4d4d8]"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-[#0e0e10]">
                                {c.hostname}
                              </span>
                              <span className="font-mono text-[11px] text-[#71717a]">
                                {c.mgmt_ip}
                              </span>
                              {c.dedup_reason && (
                                <span className="font-mono text-[10px] font-semibold text-red-700">
                                  Duplicate ({c.dedup_reason})
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[#52525b]">
                              {c.vendor} &middot; {c.role} &middot;{" "}
                              {c.building ? `${c.building} ${floorShort(c.floor)}` : "Needs location"}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[11px] font-semibold text-[#b45309] tabular-nums">
                            {c.confidence_score}%
                          </span>
                          <button
                            type="button"
                            onClick={() => setDrawerCandidate(c)}
                            className="rounded border border-[#e8e8ec] bg-white px-2 py-1 text-[11px] text-[#52525b] hover:text-[#0e0e10]"
                          >
                            Signals
                          </button>
                          <button
                            type="button"
                            disabled={isSandbox || busy}
                            onClick={() => void handleApprove([c.id], "manual_approved")}
                            className="rounded bg-[#0e0e10] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#27272a] disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={isSandbox || busy}
                            onClick={() => void handleDismiss([c.id])}
                            className="rounded border border-[#e8e8ec] bg-white px-2 py-1 text-[11px] text-[#52525b] hover:text-red-700"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Confidence Breakdown Drawer */}
      {drawerCandidate && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#0e0e10]/30"
          onClick={() => setDrawerCandidate(null)}
        >
          <div
            className="w-full max-w-md bg-white h-full border-l border-[#e8e8ec] p-5 overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#e8e8ec] pb-3">
              <div>
                <h3 className="font-mono text-sm font-semibold text-[#0e0e10]">
                  {drawerCandidate.hostname}
                </h3>
                <p className="font-mono text-[11px] text-[#71717a]">
                  {drawerCandidate.mgmt_ip}
                  {drawerCandidate.chassis_serial ? ` · S/N ${drawerCandidate.chassis_serial}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerCandidate(null)}
                aria-label="Close breakdown drawer"
                className="p-1 text-[#71717a] hover:text-[#0e0e10]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-between rounded-md border border-[#e8e8ec] bg-[#fafafa] px-3.5 py-2.5 text-xs">
              <span className="font-medium text-[#52525b]">Confidence Score</span>
              <span className="font-mono text-sm font-bold text-[#0e0e10] tabular-nums">
                {drawerCandidate.confidence_score}%
              </span>
            </div>

            {drawerCandidate.dedup_reason && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                Duplicate check triggered on{" "}
                <span className="font-mono font-semibold">{drawerCandidate.dedup_reason}</span>.
                Verify whether this is DHCP drift, an RMA swap, or a rename before approving.
              </div>
            )}

            <ul className="divide-y divide-[#e8e8ec] border border-[#e8e8ec] rounded-md">
              {drawerCandidate.confidenceSignals.map((sig) => (
                <li key={sig.key} className="px-3 py-2.5 flex items-start gap-2.5 text-xs">
                  {sig.passed ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#0e0e10]">{sig.label}</span>
                      <span className="font-mono text-[10px] text-[#71717a] tabular-nums">
                        +{sig.passed ? sig.weight : 0}/{sig.weight}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#52525b] mt-0.5">{sig.detail}</p>
                  </div>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#e8e8ec]">
              <button
                type="button"
                disabled={isSandbox || busy}
                onClick={() =>
                  void handleDismiss([drawerCandidate.id], {
                    ruleType: "ip",
                    pattern: drawerCandidate.mgmt_ip,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 text-xs font-medium text-[#52525b] hover:text-red-700 disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Dismiss &amp; Ignore IP</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
