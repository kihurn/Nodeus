import { useEffect, useRef, useState } from "react";
import { Cable, Check, CheckCircle2, CircleAlert, Loader2 } from "lucide-react";
import { apiJson } from "../lib/auth-client";
import { askForPort, ConsoleLink, serialSupported, leaveGuard } from "../lib/console-link";
import {
  buildStagingPlan,
  checkStaging,
  maskSecrets,
  PRESETS,
  readIdentity,
  type StagingInput,
  type StagingPlan,
} from "../shared/staging";
import { floorLabel } from "../utils/hostnameParser";

type Stage = "connect" | "form" | "preview" | "applying" | "done";
type Identity = ReturnType<typeof readIdentity>;

const STEPS: Array<[Stage, string]> = [
  ["connect", "Connect"],
  ["form", "Details"],
  ["preview", "Check"],
  ["applying", "Apply"],
  ["done", "Deploy"],
];
const FLOORS = ["LG", "G", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];

const EMPTY: StagingInput = {
  hostname: "",
  building: "",
  floor: "",
  mgmtVlan: 99,
  mgmtIp: "",
  mgmtMask: "255.255.255.0",
  gateway: "",
  uplinkPort: "GigabitEthernet0/0/24",
  accessFrom: 1,
  accessTo: 23,
  preset: PRESETS[0].id,
  accessVlan: PRESETS[0].vlan,
  adminUser: "admin",
  adminPassword: "",
};

const field =
  "w-full rounded-md border border-[#d7d7db] bg-white px-3 py-2 text-xs text-[#21201e] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70";
const primary =
  "inline-flex items-center gap-2 rounded-md bg-[#21201e] px-4 py-2 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-50";
const secondary =
  "rounded-md border border-[#d7d7db] bg-white px-4 py-2 text-xs font-medium text-[#21201e] hover:bg-[#f0f0f1]";

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5 text-xs font-medium text-[#21201e]">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-[11px] font-normal text-[#6e6a62]">{hint}</span>}
    </label>
  );
}

export function AddSwitchView({
  buildings,
  onFinished,
  onOpenDevices,
}: {
  buildings: string[];
  onFinished: () => void;
  onOpenDevices: () => void;
}) {
  const [stage, setStage] = useState<Stage>("connect");
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [form, setForm] = useState<StagingInput>(EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [terminal, setTerminal] = useState("");
  const [typed, setTyped] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0, now: "" });
  const [missing, setMissing] = useState<string[]>([]);
  const [collectorLogin, setCollectorLogin] = useState(true);
  const link = useRef<ConsoleLink | null>(null);
  const screen = useRef<HTMLPreElement>(null);

  useEffect(() => () => void link.current?.close(), []);
  const applying = busy && stage === "applying";
  useEffect(() => {
    if (!applying) return;
    leaveGuard.message = "The switch is still being set up. Leaving now stops it half way. Leave?";
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      leaveGuard.message = "";
      window.removeEventListener("beforeunload", warn);
    };
  }, [applying]);
  useEffect(() => {
    screen.current?.scrollTo(0, screen.current.scrollHeight);
  }, [terminal]);

  const set = (patch: Partial<StagingInput>) => setForm((f) => ({ ...f, ...patch }));
  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const connect = () =>
    attempt(async () => {
      if (!link.current) {
        const next = new ConsoleLink(await askForPort(), (t) =>
          setTerminal((old) => maskSecrets(old + t).slice(-20_000)),
        );
        await next.open();
        link.current = next;
        setConnected(true);
      }
      const l = link.current;
      await l.command("");
      await l.command("return");
      await l.command("screen-length 0 temporary");
      const id = readIdentity(await l.command("display version"), await l.command("display esn"));
      if (!id.osVersion) {
        throw new Error("This is not a Huawei VRP switch. Console setup supports only Huawei for now.");
      }
      setIdentity(id);
      setStage("form");
    });

  const check = () => {
    const problems = checkStaging(form);
    if (problems.length) return setError(problems.join(" "));
    setError("");
    setStage("preview");
  };

  const apply = () =>
    attempt(async () => {
      const l = link.current!;
      const plan = await apiJson<StagingPlan & { collectorLogin: boolean }>("/api/staging/plan", {
        method: "POST",
        body: form,
      });
      setCollectorLogin(plan.collectorLogin);
      setStage("applying");
      setProgress({ done: 0, total: plan.commands.length + 2, now: "" });
      for (const [i, cmd] of plan.commands.entries()) {
        setProgress({ done: i, total: plan.commands.length + 2, now: maskSecrets(cmd) });
        await l.command(cmd);
      }
      setProgress((p) => ({ ...p, done: p.total - 2, now: "Reading the config back" }));
      const config = await l.command("display current-configuration", 30_000);
      const lines = new Set(config.split("\n").map((x) => x.trim()));
      const absent = plan.verify.filter((v) => !lines.has(v));
      setMissing(absent);
      if (absent.length) {
        throw new Error("The switch did not keep every setting, so nothing was saved. Restart it to undo.");
      }
      setProgress((p) => ({ ...p, done: p.total - 1, now: "Saving on the switch" }));
      await l.command("save");
      const { adminPassword: _secret, ...input } = form;
      await apiJson("/api/staging/complete", { method: "POST", body: { input, identity } });
      setProgress((p) => ({ ...p, done: p.total, now: "" }));
      setForm((f) => ({ ...f, adminPassword: "" }));
      setStage("done");
      onFinished();
    });

  const another = () => {
    void link.current?.close();
    link.current = null;
    setConnected(false);
    setIdentity(null);
    setTerminal("");
    setForm((f) => ({ ...f, hostname: "", mgmtIp: "", adminPassword: "" }));
    setStage("connect");
  };

  const stepIndex = STEPS.findIndex(([s]) => s === stage);
  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-[#d7d7db] bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d7d7db] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#21201e]">Add a switch</h2>
            <p className="text-xs text-[#6e6a62]">
              Prepare a new switch at your desk with the console cable, then plug it in anywhere.
            </p>
          </div>
          <ol className="flex flex-wrap gap-4 text-xs">
            {STEPS.map(([id, label], i) => (
              <li
                key={id}
                aria-current={i === stepIndex ? "step" : undefined}
                className={`flex items-center gap-1.5 ${i === stepIndex ? "font-semibold text-[#21201e]" : i < stepIndex ? "text-[#059669]" : "text-[#6e6a62]"}`}
              >
                {i < stepIndex ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <span>{i + 1}</span>}
                {label}
              </li>
            ))}
          </ol>
        </header>

        <div key={stage} className="nodeus-view-enter space-y-5 p-6">
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-[#b91c1c]">
              <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}

          {stage === "connect" && (
            <div className="space-y-4 text-xs text-[#54514b]">
              <ol className="list-decimal space-y-1.5 pl-4">
                <li>Power on the switch and wait until it has started (about 3 minutes).</li>
                <li>Plug the console cable into the switch and this computer.</li>
                <li>Press Connect and choose the USB serial port.</li>
              </ol>
              {serialSupported() ? (
                <button type="button" onClick={() => void connect()} disabled={busy} className={primary}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Cable className="h-4 w-4" aria-hidden="true" />}
                  {busy ? "Talking to the switch..." : connected ? "Try again" : "Connect"}
                </button>
              ) : (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-[#92400e]">
                  This browser cannot use a console cable. Open Nodeus in Chrome or Edge, over https or
                  on localhost.
                </p>
              )}
            </div>
          )}

          {stage === "form" && (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                check();
              }}
            >
              <p className="flex items-center gap-2 text-xs text-[#059669]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Found Huawei {identity?.model}, {identity?.osVersion}, serial {identity?.serial}
              </p>
              <fieldset>
                <legend className="mb-2 text-xs font-medium text-[#21201e]">What is it for?</legend>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {PRESETS.map((p) => (
                    <label
                      key={p.id}
                      className={`cursor-pointer rounded-md border p-3 text-xs ${form.preset === p.id ? "border-[#21201e] bg-[#f0f0f1]" : "border-[#d7d7db] hover:bg-[#f5f5f6]"}`}
                    >
                      <input
                        type="radio"
                        name="preset"
                        className="sr-only"
                        checked={form.preset === p.id}
                        onChange={() => set({ preset: p.id, accessVlan: p.vlan })}
                      />
                      <span className="block font-semibold text-[#21201e]">{p.label}</span>
                      <span className="mt-1 block text-[11px] text-[#6e6a62]">{p.hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <Field label="Switch name">
                  <input required value={form.hostname} onChange={(e) => set({ hostname: e.target.value })} placeholder="nb-level_2-idf_05" className={`${field} font-mono`} />
                </Field>
                <Field label="Building">
                  <input list="known-buildings" value={form.building} onChange={(e) => set({ building: e.target.value })} className={field} />
                  <datalist id="known-buildings">
                    {buildings.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Floor">
                  <select value={form.floor} onChange={(e) => set({ floor: e.target.value })} className={field}>
                    <option value="">Not set</option>
                    {FLOORS.map((f) => (
                      <option key={f} value={f}>
                        {floorLabel(f)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Management address">
                  <input required value={form.mgmtIp} onChange={(e) => set({ mgmtIp: e.target.value })} placeholder="10.10.0.25" className={`${field} font-mono`} />
                </Field>
                <Field label="Subnet mask">
                  <input required value={form.mgmtMask} onChange={(e) => set({ mgmtMask: e.target.value })} className={`${field} font-mono`} />
                </Field>
                <Field label="Gateway">
                  <input required value={form.gateway} onChange={(e) => set({ gateway: e.target.value })} placeholder="10.10.0.1" className={`${field} font-mono`} />
                </Field>
                <Field label="Management VLAN" hint="The port it plugs into must carry this VLAN too.">
                  <input type="number" min={2} max={4094} value={form.mgmtVlan} onChange={(e) => set({ mgmtVlan: Number(e.target.value) })} className={field} />
                </Field>
                <Field label="VLAN for the ports">
                  <input type="number" min={2} max={4094} value={form.accessVlan} onChange={(e) => set({ accessVlan: Number(e.target.value) })} className={field} />
                </Field>
                <Field label="Uplink port">
                  <input required value={form.uplinkPort} onChange={(e) => set({ uplinkPort: e.target.value })} className={`${field} font-mono`} />
                </Field>
                <Field label="Ports in use">
                  <span className="flex items-center gap-2 font-normal">
                    <input type="number" min={1} max={48} aria-label="First port" value={form.accessFrom} onChange={(e) => set({ accessFrom: Number(e.target.value) })} className={field} />
                    to
                    <input type="number" min={1} max={48} aria-label="Last port" value={form.accessTo} onChange={(e) => set({ accessTo: Number(e.target.value) })} className={field} />
                  </span>
                </Field>
                <Field label="Admin user">
                  <input required autoComplete="off" value={form.adminUser} onChange={(e) => set({ adminUser: e.target.value })} className={`${field} font-mono`} />
                </Field>
                <Field label="Admin password" hint="You will need it for changes later. Nodeus does not keep it.">
                  <input required type="password" autoComplete="new-password" value={form.adminPassword} onChange={(e) => set({ adminPassword: e.target.value })} className={field} />
                </Field>
              </div>
              <button type="submit" className={primary}>
                Check the config
              </button>
            </form>
          )}

          {stage === "preview" && (
            <div className="space-y-4">
              <p className="text-xs text-[#54514b]">
                These commands go to the switch. Nothing has been sent yet. The collector&apos;s read-only
                login is added when you press Apply.
              </p>
              <pre className="max-h-80 overflow-auto rounded-md border border-[#d7d7db] bg-[#f5f5f6] p-4 font-mono text-[11px] leading-relaxed text-[#21201e]">
                {buildStagingPlan(form, null).commands.map(maskSecrets).join("\n")}
              </pre>
              <div className="flex gap-2">
                <button type="button" onClick={() => void apply()} disabled={busy} className={primary}>
                  Apply to the switch
                </button>
                <button type="button" onClick={() => setStage("form")} className={secondary}>
                  Back
                </button>
              </div>
            </div>
          )}

          {stage === "applying" && (
            <div className="space-y-3 text-xs text-[#54514b]">
              <div className="h-2 overflow-hidden rounded-full bg-[#e9e9eb]">
                <div
                  className="h-full origin-left bg-[#059669] transition-transform duration-200 ease-out"
                  style={{ transform: `scaleX(${progress.done / Math.max(1, progress.total)})` }}
                />
              </div>
              <p role="status" className="font-mono">
                {progress.done} of {progress.total} {progress.now}
              </p>
              {missing.length > 0 && <p className="text-[#b91c1c]">Missing: {missing.join(", ")}</p>}
              {error && (
                <button type="button" onClick={() => setStage("form")} className={secondary}>
                  Back to the details
                </button>
              )}
            </div>
          )}

          {stage === "done" && (
            <div className="space-y-4 text-xs text-[#54514b]">
              <p className="flex items-center gap-2 text-sm font-semibold text-[#059669]">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> {form.hostname || "The switch"} is ready to deploy
              </p>
              <p>
                Config checked and saved on the switch, and recorded in Nodeus. Unplug the console cable,
                install the switch, and connect {form.uplinkPort} to the network. Nodeus shows it as up
                within a minute of it coming online.
              </p>
              {!collectorLogin && (
                <p className="text-[#b45309]">
                  No collector login is saved, so Nodeus will only ping this switch. Add one in Discovery, step 2.
                </p>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={another} className={primary}>
                  Add another switch
                </button>
                <button type="button" onClick={onOpenDevices} className={secondary}>
                  See devices
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {connected && stage !== "done" && (
        <section className="rounded-lg border border-[#d7d7db] bg-white p-4 space-y-3">
          <h3 className="text-xs font-semibold text-[#21201e]">Console</h3>
          <pre ref={screen} aria-label="Console output" className="h-48 overflow-auto rounded-md bg-[#21201e] p-3 font-mono text-[11px] leading-relaxed text-[#e9e9eb]">
            {terminal}
          </pre>
          {stage === "connect" && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void link.current?.type(`${typed}\r`);
                setTyped("");
              }}
            >
              <input
                type="password"
                autoComplete="off"
                aria-label="Type into the console"
                placeholder="If the switch asks for a login or a new password, type it here"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className={field}
              />
              <button type="submit" className={secondary}>
                Send
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
