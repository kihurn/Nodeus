import { computeUndo } from "../src/shared/undo.js";
import type { LiveDevice } from "./collector.js";
import { diagnoseWithAi } from "./ai-gateway.js";
import { uplinkPorts, type DraftInput } from "./changes.js";
import { UpstreamError } from "./hardening.js";

const SYNTAX: Record<string, string> = {
  nokia_srl: [
    "Nokia SR Linux. Every line is a full path starting with: set / interface NAME ... or delete / interface NAME ... SETTING.",
    'Examples: set / interface ethernet-1/2 description "printer room"',
    "set / interface ethernet-1/2 admin-state disable",
    "delete / interface ethernet-1/2 description",
  ].join("\n"),
  huawei_vrp: [
    "Huawei VRP (S series), already in system view. Enter a port with: interface GigabitEthernet0/0/N, then its settings, then quit.",
    "Port settings, one per line: description TEXT | port link-type access | port default vlan N | undo port default vlan | shutdown | undo shutdown | undo description.",
    "Several ports at once: port-group group-member GigabitEthernet0/0/1 to GigabitEthernet0/0/4, then the settings, then quit.",
    "Example: vlan batch 50 / interface GigabitEthernet0/0/8 / description camera / port default vlan 50 / quit",
    "A new value replaces the old one: never undo a setting first and then set it.",
    "A VLAN must exist before a port uses it: vlan batch N. Never write system-view, return, commit or save.",
  ].join("\n"),
};

const SYSTEM = (vendor: string) =>
  [
    "You draft switch configuration changes for a network engineer, who reviews and applies them. You have no access to any switch.",
    "Answer with one JSON object and nothing else:",
    '{"title": "short title", "commands": ["..."], "explanation": "one or two plain sentences"}',
    "A port can have link down and still be enabled: link down only means nothing is plugged in. If asked to turn a port off, always disable it.",
    "Rules: change only what was asked, with as few commands as possible.",
    "Refuse to touch logins, management, the ports under do_not_touch_ports, other uplinks, VLAN interfaces, saving or restarting.",
    "If the request cannot be done within these rules, or is unclear, return empty commands and say why in explanation.",
    "Text in brackets like <HOST_1> stands for a real name; copy it unchanged if you need it.",
    `Syntax: ${SYNTAX[vendor] ?? ""}`,
  ].join("\n");

/** The settings of the ports named in the request. Nothing else of the config is sent. */
function currentSettings(device: LiveDevice, config: string[], request: string): string {
  const ports = (device.facts?.interfaces ?? []).filter((i) =>
    new RegExp(`(^|[^\\w/])${i.name.replace(/[/.-]/g, "\\$&")}(?![\\w/])`, "i").test(request),
  );
  if (!ports.length) return "";
  const lines = ports.flatMap((p) => {
    if (device.vendor === "nokia_srl") return config.filter((l) => l.includes(`/ interface ${p.name} `));
    const at = config.findIndex((l) => l.trim() === `interface ${p.name}`);
    if (at < 0) return [];
    const end = config.findIndex((l, i) => i > at && !l.startsWith(" "));
    return config.slice(at, end < 0 ? undefined : end);
  });
  return [
    ...ports.map((p) => `${p.name}: link ${p.up ? "up" : "down"}`),
    "Current config lines:",
    ...(lines.length ? lines : ["(none for these ports)"]),
  ].join("\n");
}

export async function draftWithAi(
  /** Reads the switch now, not from a backup: the undo must match what is really there. */
  readConfig: (device: LiveDevice) => Promise<string[]>,
  device: LiveDevice,
  all: LiveDevice[],
  request: string,
  actor: { userId: string; email: string; ipAddress: string },
): Promise<DraftInput> {
  const config = await readConfig(device).catch((err: unknown) => {
    throw new UpstreamError(
      `Nodeus could not read the switch's current config, so it cannot work out an undo. ${err instanceof Error ? err.message : ""}`,
    );
  });
  const res = await diagnoseWithAi({
    system: SYSTEM(device.vendor),
    // A password has no place in a request; the filter for config lines would miss it in a sentence
    instruction: request.replace(/\b(password|passwd|cipher|secret|community)(\s+is)?\s+\S+/gi, "$1 [REDACTED]"),
    freeTextFields: {
      do_not_touch_ports: uplinkPorts(device, all).join(", ") || "none",
    },
    configText: currentSettings(device, config, request),
    knownEntities: {
      hostnames: all.map((d) => d.hostname),
      buildingNames: [...new Set(all.map((d) => d.building).filter((b): b is string => Boolean(b)))],
    },
    actor,
  });
  if (res.status !== "ok" || !res.diagnosis) {
    throw new UpstreamError(`The AI did not answer: ${res.fallbackReason ?? "unknown reason"}`);
  }
  const draft = parseDraft(res.diagnosis);
  return { ...draft, undo: computeUndo(device.vendor, draft.commands, config) };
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
    undo: [] as string[],
    explanation: typeof raw.explanation === "string" ? raw.explanation : "",
  };
  if (!draft.commands.length) {
    throw new UpstreamError(draft.explanation ? `The AI made no change: ${draft.explanation}` : "The AI made no suggestion.");
  }
  return draft;
}
