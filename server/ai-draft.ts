import type { LiveDevice } from "./collector.js";
import { diagnoseWithAi } from "./ai-gateway.js";
import { uplinkPorts, type DraftInput } from "./changes.js";
import { listVersions, oxidizedConfigured, readVersion } from "./configs.js";
import { UpstreamError } from "./hardening.js";

const SYNTAX: Record<string, string> = {
  nokia_srl: [
    "Nokia SR Linux. Every line is a full path starting with: set / interface NAME ... or delete / interface NAME ... SETTING.",
    'Examples: set / interface ethernet-1/2 description "printer room"',
    "set / interface ethernet-1/2 admin-state disable",
    "delete / interface ethernet-1/2 description",
    "To undo a new setting, delete it. To undo a changed setting, set the old value again.",
  ].join("\n"),
  huawei_vrp: [
    "Huawei VRP (S series), already in system view. Enter a port with: interface GigabitEthernet0/0/N, then its settings, then quit.",
    "Port settings: description TEXT | port link-type access | port default vlan N | shutdown | undo shutdown | undo description.",
    "A VLAN must exist before a port uses it: vlan batch N. Never write system-view, return, commit or save.",
    "To undo, enter the same port and set the old value again.",
  ].join("\n"),
};

const SYSTEM = (vendor: string) =>
  [
    "You draft switch configuration changes for a network engineer, who reviews and applies them. You have no access to any switch.",
    "Answer with one JSON object and nothing else:",
    '{"title": "short title", "commands": ["..."], "undo": ["..."], "explanation": "one or two plain sentences"}',
    "Rules: change only what was asked. undo must return the switch to the state shown in the current settings.",
    "Never touch logins, management, uplinks, VLAN interfaces, saving or restarting.",
    "If the request cannot be done within these rules, or is unclear, return empty commands and say why in explanation.",
    "Text in brackets like <HOST_1> stands for a real name; copy it unchanged if you need it.",
    `Syntax: ${SYNTAX[vendor] ?? ""}`,
  ].join("\n");

/** The settings of the ports named in the request, from the last backup. Nothing else is sent. */
async function currentSettings(device: LiveDevice, request: string): Promise<string> {
  const ports = (device.facts?.interfaces ?? []).filter((i) =>
    new RegExp(`(^|[^\\w/])${i.name.replace(/[/.-]/g, "\\$&")}(?![\\w/])`, "i").test(request),
  );
  const known = ports.map(
    (p) => `${p.name}: link ${p.up ? "up" : "down"}, description ${p.description ? `"${p.description}"` : "not known"}`,
  );
  if (!ports.length || !oxidizedConfigured) return known.join("\n");
  try {
    const [latest] = await listVersions(device.hostname);
    const config = latest ? await readVersion(device.hostname, latest.oid) : [];
    const lines = ports.flatMap((p) => {
      if (device.vendor === "nokia_srl") return config.filter((l) => l.includes(`/ interface ${p.name} `));
      const at = config.findIndex((l) => l.trim() === `interface ${p.name}`);
      return at < 0 ? [] : config.slice(at, config.findIndex((l, i) => i > at && l.trim() === "#"));
    });
    return [...known, "Current config lines:", ...(lines.length ? lines : ["(none for these ports)"])].join("\n");
  } catch {
    return known.join("\n");
  }
}

export async function draftWithAi(
  device: LiveDevice,
  all: LiveDevice[],
  request: string,
  actor: { userId: string; email: string; ipAddress: string },
): Promise<DraftInput> {
  const res = await diagnoseWithAi({
    system: SYSTEM(device.vendor),
    freeTextFields: {
      request,
      do_not_touch_ports: uplinkPorts(device, all).join(", ") || "none",
    },
    configText: await currentSettings(device, request),
    knownEntities: {
      hostnames: all.map((d) => d.hostname),
      buildingNames: [...new Set(all.map((d) => d.building).filter((b): b is string => Boolean(b)))],
    },
    actor,
  });
  if (res.status !== "ok" || !res.diagnosis) {
    throw new UpstreamError(`The AI did not answer: ${res.fallbackReason ?? "unknown reason"}`);
  }
  return parseDraft(res.diagnosis);
}

export function parseDraft(answer: string): DraftInput {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(json ?? "") as Record<string, unknown>;
  } catch {
    throw new UpstreamError("The AI's answer was not in the expected form. Try again or word it differently.");
  }
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean) : [];
  const draft = {
    title: typeof raw.title === "string" ? raw.title : "Change",
    commands: strings(raw.commands),
    undo: strings(raw.undo),
    explanation: typeof raw.explanation === "string" ? raw.explanation : "",
  };
  if (!draft.commands.length) {
    throw new UpstreamError(draft.explanation ? `The AI made no change: ${draft.explanation}` : "The AI made no suggestion.");
  }
  return draft;
}
