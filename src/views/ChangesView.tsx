import { useCallback, useEffect, useState } from "react";
import { Bot, Check, CircleAlert, Loader2, PencilLine, ShieldCheck, Undo2, X } from "lucide-react";
import { apiFetch, apiJson } from "../lib/auth-client";
import { portsNamed } from "../shared/change-guard";
import type { ConfigDiffLine, SwitchDevice } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";

interface Change {
  id: string;
  device_id: string;
  hostname: string;
  title: string;
  request: string;
  explanation: string;
  commands: string[];
  undo: string[];
  source: "ai" | "engineer";
  status: "draft" | "applying" | "done" | "undone" | "failed" | "rejected";
  created_by: string;
  created_at: string;
  decided_by: string | null;
  result: string | null;
  diff: ConfigDiffLine[] | null;
}

const STATUS: Record<Change["status"], { label: string; tone: string }> = {
  draft: { label: "Waiting for you", tone: "bg-amber-50 text-[#92400e] border-amber-300" },
  applying: { label: "Applying", tone: "bg-sky-50 text-sky-800 border-sky-200" },
  done: { label: "Applied", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  undone: { label: "Undone", tone: "bg-[#e9e9eb] text-[#54514b] border-[#d7d7db]" },
  failed: { label: "Failed", tone: "bg-red-50 text-[#b91c1c] border-red-200" },
  rejected: { label: "Rejected", tone: "bg-[#e9e9eb] text-[#54514b] border-[#d7d7db]" },
};
const CAN_CHANGE = new Set(["Huawei", "Nokia"]);
const field =
  "w-full rounded-md border border-[#d7d7db] bg-white px-3 py-2 text-xs text-[#21201e] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70";
const primary =
  "inline-flex items-center gap-1.5 rounded-md bg-[#21201e] px-4 py-2 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-50";
const secondary =
  "inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-white px-4 py-2 text-xs font-medium text-[#21201e] hover:bg-[#f0f0f1] disabled:opacity-50";

function Commands({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <h4 className="text-xs font-semibold text-[#21201e]">{title}</h4>
      <pre className="whitespace-pre-wrap break-words rounded-md border border-[#d7d7db] bg-[#f5f5f6] p-3 font-mono text-[11px] leading-relaxed text-[#21201e]">
        {lines.join("\n")}
      </pre>
    </div>
  );
}

export function ChangesView({ devices }: { devices: SwitchDevice[] }) {
  const targets = devices.filter((d) => CAN_CHANGE.has(d.vendor));
  const [changes, setChanges] = useState<Change[]>([]);
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(false);
  const [byHand, setByHand] = useState(false);
  const [deviceId, setDeviceId] = useState("");
  const [request, setRequest] = useState("");
  const [title, setTitle] = useState("");
  const [commands, setCommands] = useState("");
  const [undo, setUndo] = useState("");
  const [login, setLogin] = useState({ username: "", password: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [refused, setRefused] = useState<string[]>([]);

  const load = useCallback(async () => {
    const res = await apiJson<{ changes: Change[] }>("/api/changes");
    setChanges(res.changes);
    return res.changes;
  }, []);
  useEffect(() => {
    load().then(
      (list) => {
        setSelected((s) => s || list[0]?.id || "");
        if (!list.length) setCreating(true);
      },
      (e: Error) => setError(e.message),
    );
  }, [load]);

  const change = changes.find((c) => c.id === selected);
  const inUse = change
    ? (devices
        .find((d) => d.id === change.device_id)
        ?.ssh.interfaces.filter((i) => i.status === "up" && portsNamed(change.commands).includes(i.name))
        .map((i) => i.name) ?? [])
    : [];
  const clearMessages = () => {
    setError("");
    setProblems([]);
    setRefused([]);
  };

  const create = async () => {
    clearMessages();
    setBusy(byHand ? "Checking..." : "Asking the AI...");
    try {
      const res = await apiFetch(byHand ? "/api/changes" : "/api/changes/ask", {
        method: "POST",
        body: JSON.stringify(byHand ? { deviceId, title, commands, undo } : { deviceId, request }),
      });
      const data = (await res.json()) as { id?: string; error?: string; message?: string; problems?: string[]; draft?: { commands: string[] } };
      if (!res.ok || !data.id) {
        setError(data.message ?? data.error ?? `HTTP ${res.status}`);
        setProblems(data.problems ?? []);
        setRefused(data.draft?.commands ?? []);
        return;
      }
      await load();
      setSelected(data.id);
      setCreating(false);
      setRequest("");
      setTitle("");
      setCommands("");
      setUndo("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const decide = async (action: "apply" | "reject") => {
    clearMessages();
    setBusy(action === "apply" ? "Applying and checking. This takes about 15 seconds." : "Saving...");
    try {
      await apiJson(`/api/changes/${selected}/${action}`, { method: "POST", body: action === "apply" ? login : {} });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLogin((l) => ({ ...l, password: "" }));
      setBusy("");
      await load().catch(() => {});
    }
  };

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
      <section className="overflow-hidden rounded-lg border border-[#d7d7db] bg-white lg:col-span-4">
        <header className="flex items-center justify-between border-b border-[#d7d7db] px-4 py-3">
          <h2 className="text-sm font-semibold text-[#21201e]">Changes</h2>
          <button type="button" className={secondary} onClick={() => (setCreating(true), clearMessages())}>
            New change
          </button>
        </header>
        {changes.length === 0 && <p className="p-4 text-xs text-[#6e6a62]">No changes yet.</p>}
        <ul className="max-h-[640px] divide-y divide-[#d7d7db]/70 overflow-y-auto">
          {changes.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={!creating && c.id === selected}
                onClick={() => (setSelected(c.id), setCreating(false), clearMessages())}
                className={`w-full space-y-1 px-4 py-3 text-left text-xs ${!creating && c.id === selected ? "bg-[#e9e9eb]" : "hover:bg-[#f0f0f1]"}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-[#21201e]">{c.title}</span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATUS[c.status].tone}`}>
                    {STATUS[c.status].label}
                  </span>
                </span>
                <span className="block text-[11px] text-[#6e6a62]">
                  <span className="font-mono">{c.hostname}</span> · {formatRelativeTime(c.created_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-5 rounded-lg border border-[#d7d7db] bg-white p-6 lg:col-span-8">
        {error && (
          <div role="alert" className="nodeus-pop-in space-y-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-[#b91c1c]">
            <p className="flex items-start gap-2">
              <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
            {problems.length > 0 && (
              <ul className="list-disc space-y-1 pl-9">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            {refused.length > 0 && <Commands title="What it suggested (not kept)" lines={refused} />}
          </div>
        )}

        {creating ? (
          <form
            className="nodeus-view-enter space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="flex gap-2" role="tablist" aria-label="How to write the change">
              <button type="button" role="tab" aria-selected={!byHand} onClick={() => setByHand(false)} className={byHand ? secondary : primary}>
                <Bot className="h-3.5 w-3.5" aria-hidden="true" /> Ask the AI
              </button>
              <button type="button" role="tab" aria-selected={byHand} onClick={() => setByHand(true)} className={byHand ? primary : secondary}>
                <PencilLine className="h-3.5 w-3.5" aria-hidden="true" /> Write it myself
              </button>
            </div>
            <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
              <span>Switch</span>
              <select required value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className={field}>
                <option value="">Choose a switch</option>
                {targets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.hostname} ({d.vendor}, {d.ip})
                  </option>
                ))}
              </select>
            </label>
            {byHand ? (
              <>
                <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
                  <span>Title</span>
                  <input required value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
                </label>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
                    <span>Commands</span>
                    <textarea required rows={6} value={commands} onChange={(e) => setCommands(e.target.value)} className={`${field} font-mono`} />
                  </label>
                  <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
                    <span>Commands that undo it</span>
                    <textarea required rows={6} value={undo} onChange={(e) => setUndo(e.target.value)} className={`${field} font-mono`} />
                  </label>
                </div>
              </>
            ) : (
              <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
                <span>What should change?</span>
                <textarea
                  required
                  rows={4}
                  value={request}
                  onChange={(e) => setRequest(e.target.value)}
                  placeholder="Name ethernet-1/2 'printer room' and leave everything else as it is"
                  className={field}
                />
                <span className="block text-[11px] font-normal text-[#6e6a62]">
                  The AI sees your words and the settings of the ports you name. Switch names, addresses and
                  passwords are removed first. It cannot reach the switch.
                </span>
              </label>
            )}
            <button type="submit" disabled={Boolean(busy)} className={primary}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {busy || (byHand ? "Check it" : "Ask for a draft")}
            </button>
          </form>
        ) : change ? (
          <div key={change.id} className="nodeus-view-enter space-y-5">
            <header className="space-y-1">
              <h3 className="text-base font-semibold text-[#21201e]">{change.title}</h3>
              <p className="text-xs text-[#6e6a62]">
                <span className="font-mono">{change.hostname}</span> · {change.source === "ai" ? "drafted by the AI for" : "written by"}{" "}
                {change.created_by}
                {change.decided_by && ` · decided by ${change.decided_by}`}
              </p>
              {change.request && <p className="text-xs text-[#54514b]">Asked for: “{change.request}”</p>}
              {change.explanation && <p className="text-xs text-[#54514b]">{change.explanation}</p>}
            </header>
            <div className="grid gap-4 md:grid-cols-2">
              <Commands title="Commands" lines={change.commands} />
              <Commands
                title={change.source === "ai" ? "Undo (worked out by Nodeus from the live config)" : "Undo"}
                lines={change.undo}
              />
            </div>

            {change.status === "draft" && (
              <form
                className="space-y-4 border-t border-[#d7d7db] pt-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void decide("apply");
                }}
              >
                {inUse.length > 0 && (
                  <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-[#92400e]">
                    <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {inUse.length === 1 ? "This port is" : "These ports are"} in use right now:{" "}
                      <span className="font-mono">{inUse.join(", ")}</span>
                    </span>
                  </p>
                )}
                <p className="flex items-start gap-2 text-xs text-[#54514b]">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
                  Passed the safety rules. When you apply it, Nodeus checks that the switch, its ports and its
                  neighbors still work, and undoes the change if they do not.
                </p>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
                    <span>Your user on this switch</span>
                    <input required autoComplete="off" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} className={field} />
                  </label>
                  <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
                    <span>Password (used once, not stored)</span>
                    <input required type="password" autoComplete="off" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} className={field} />
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <button type="submit" disabled={Boolean(busy)} className={primary}>
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}{" "}
                    Approve and apply
                  </button>
                  <button type="button" disabled={Boolean(busy)} onClick={() => void decide("reject")} className={secondary}>
                    <X className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                  </button>
                  {busy && <span role="status" className="text-xs text-[#54514b]">{busy}</span>}
                </div>
              </form>
            )}

            {change.result && (
              <div className="nodeus-pop-in space-y-3 border-t border-[#d7d7db] pt-5">
                <p className={`flex items-start gap-2 text-xs font-medium ${change.status === "done" ? "text-[#059669]" : "text-[#b45309]"}`}>
                  {change.status === "done" ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Undo2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  {change.result}
                </p>
                {change.diff && change.diff.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-semibold text-[#21201e]">What changed in the config</h4>
                    <div className="overflow-hidden rounded-md border border-[#d7d7db] font-mono text-[11px] leading-relaxed">
                      {change.diff.map((l, i) => (
                        <p key={i} className={`break-all px-3 py-1 ${l.kind === "added" ? "bg-emerald-50 text-emerald-950" : "bg-red-50 text-red-900"}`}>
                          {l.kind === "added" ? "+" : "−"} {l.text}
                        </p>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-[#6e6a62]">Choose a change on the left, or make a new one.</p>
        )}
      </section>
    </div>
  );
}
