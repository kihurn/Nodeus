import type { EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";
import { ROLE_LABELS } from "./hostnameParser";

const STATUS_SORT_RANK: Record<EffectiveDeviceStatus, number> = {
  down: 0,
  degraded: 1,
  unreachable: 2,
  unknown: 3,
  prepared: 4,
  maintenance: 5,
  up: 6,
};

interface Column {
  label: string;
  /** Pixels, until the user drags it */
  width: number;
  /** Its badge or chart is cut off below this */
  min?: number;
  hidden?: true;
  sort: (d: SwitchDevice, uplink?: string) => string | number;
}

/** Everything the devices table can show, in the order it starts with. The device name itself is always first. */
export const COLUMNS = {
  location: { label: "Location", width: 125, sort: (d) => `${d.location.building} ${d.location.floor} ${d.location.room}` },
  status: { label: "Status", width: 130, min: 130, sort: (d) => STATUS_SORT_RANK[d.effectiveStatus] },
  response: { label: "Response", width: 186, min: 150, sort: (d) => d.ping.latencyMs ?? Number.MAX_VALUE },
  address: { label: "IP address", width: 130, hidden: true, sort: (d) => d.ip },
  model: { label: "Brand and model", width: 190, hidden: true, sort: (d) => `${d.vendor} ${d.model}` },
  type: { label: "Type", width: 140, hidden: true, sort: (d) => ROLE_LABELS[d.role] },
  uplink: { label: "Uplink", width: 200, hidden: true, sort: (_, uplink) => uplink ?? "" },
  group: { label: "Group", width: 170, hidden: true, sort: (d) => d.group ?? "" },
  software: { label: "Software", width: 160, hidden: true, sort: (d) => d.osVersion },
  pinged: { label: "Last ping", width: 120, hidden: true, sort: (d) => d.ping.lastPolledAt ?? "" },
  ssh: { label: "Last SSH check", width: 140, hidden: true, sort: (d) => d.ssh.lastRoutinePollAt ?? "" },
} satisfies Record<string, Column>;

/** Details that can stand with the device name */
export const NAME_DETAILS = { "name.type": "Type", "name.address": "IP address, brand and model", "name.uplink": "Uplink" };

export type ColumnId = keyof typeof COLUMNS;
export type NameDetail = keyof typeof NAME_DETAILS;

export interface ColumnChoice {
  /** Every column, shown or not */
  order: ColumnId[];
  hidden: Array<ColumnId | NameDetail>;
  widths: Partial<Record<ColumnId | "device", number>>;
}

const IDS = Object.keys(COLUMNS) as ColumnId[];
const startsHidden = (id: ColumnId) => "hidden" in COLUMNS[id];
export const DEFAULT_COLUMNS: ColumnChoice = { order: IDS, hidden: IDS.filter(startsHidden), widths: {} };

export const DEVICE_WIDTH = 330;
export const MAX_WIDTH = 800;
export const minWidth = (id: ColumnId | "device") =>
  id === "device" ? 200 : ((COLUMNS[id] as Column).min ?? 80);
export const clampWidth = (id: ColumnId | "device", px: number) =>
  Math.round(Math.min(MAX_WIDTH, Math.max(minWidth(id), px)));
export const widthOf = (choice: ColumnChoice, id: ColumnId | "device") =>
  choice.widths[id] ?? (id === "device" ? DEVICE_WIDTH : COLUMNS[id].width);

/** Reads a saved choice. Drops what this version does not know, and adds columns that are new in it. */
export function readColumns(saved: string | null): ColumnChoice {
  try {
    const raw = JSON.parse(saved ?? "") as Partial<ColumnChoice>;
    const known = [...new Set(raw.order!)].filter((id) => IDS.includes(id));
    const added = IDS.filter((id) => !known.includes(id));
    return {
      order: [...known, ...added],
      hidden: [
        ...raw.hidden!.filter((id) => id in NAME_DETAILS || known.includes(id as ColumnId)),
        ...added.filter(startsHidden),
      ],
      widths: Object.fromEntries(
        Object.entries(raw.widths!)
          .filter(([id, px]) => (id === "device" || IDS.includes(id as ColumnId)) && Number.isFinite(px))
          .map(([id, px]) => [id, clampWidth(id as ColumnId | "device", px)]),
      ),
    };
  } catch {
    return DEFAULT_COLUMNS;
  }
}

/** Moves a column one place up (-1) or down (1) */
export function moveColumn(order: ColumnId[], id: ColumnId, by: -1 | 1): ColumnId[] {
  const at = order.indexOf(id);
  if (!order[at + by]) return order;
  const next = [...order];
  [next[at], next[at + by]] = [next[at + by], next[at]];
  return next;
}
