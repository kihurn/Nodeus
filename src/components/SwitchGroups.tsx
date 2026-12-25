import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import { Pencil, Plus, Wand2 } from "lucide-react";
import { ActionError, useAction } from "../hooks/useAction";
import type { SwitchGroup } from "../services/liveDataAdapter";
import { NO_GROUP } from "../services/topology";
import { planAutoGroups, type GroupMove } from "../shared/switch-groups";
import type { SwitchDevice } from "../types/nodeus";
import { Modal } from "./Modal";

export interface GroupActions {
  create: (name: string, deviceIds: string[]) => Promise<void>;
  move: (moves: GroupMove[]) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

/** What a dragged switch carries */
export const DRAG_TYPE = "application/x-nodeus-switches";

const plain =
  "inline-flex items-center gap-1.5 rounded-md border border-[#c4c4ca] bg-white px-2.5 py-1 text-xs font-medium text-[#0e0e10] hover:bg-[#e9e9eb] transition-colors disabled:opacity-50";
const dark =
  "inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a2e] transition-colors disabled:opacity-50";

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal label={title} onClose={onClose} className="flex items-center justify-center bg-[#0e0e10]/35 p-4">
      <div className="nodeus-pop-in w-full max-w-md space-y-4 rounded-lg border border-[#c4c4ca] bg-white p-5 shadow-xl">
        <h3 className="text-sm font-semibold text-[#0e0e10]">{title}</h3>
        {children}
      </div>
    </Modal>
  );
}

/** Makes a group (and puts the given switches in it), or renames and deletes one. */
export function GroupDialog({
  group,
  deviceIds = [],
  size = 0,
  actions,
  onDone,
  onClose,
}: {
  group?: SwitchGroup;
  deviceIds?: string[];
  size?: number;
  actions: GroupActions;
  /** The group's name afterwards, or null when it was deleted */
  onDone: (name: string | null) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(group?.name ?? "");
  const [deleting, setDeleting] = useState(false);
  const action = useAction();
  const run = async (work: () => Promise<void>, result: string | null) => {
    if (await action.run(work)) onDone(result);
  };
  return (
    <Dialog title={group ? "Edit group" : "New group"} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = name.trim().replace(/\s+/g, " ");
          void run(() => (group ? actions.rename(group.id, clean) : actions.create(clean, deviceIds)), clean);
        }}
      >
        <label className="block space-y-1 text-xs font-medium text-[#0e0e10]">
          <span>Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={60}
            autoFocus
            className="w-full rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
          />
        </label>
        {deviceIds.length > 0 && (
          <p className="text-xs text-[#54514b]">
            {deviceIds.length} selected {deviceIds.length === 1 ? "switch goes" : "switches go"} into it.
          </p>
        )}
        <ActionError error={action.error} />
        {group && deleting ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#b91c1c]">
            <span>Delete the group? Its {size} {size === 1 ? "switch stays" : "switches stay"}, without a group.</span>
            <span className="flex gap-2">
              <button type="button" className={plain} onClick={() => setDeleting(false)}>Keep</button>
              <button
                type="button"
                disabled={action.busy}
                onClick={() => void run(() => actions.remove(group.id), null)}
                className="rounded-md bg-[#dc2626] px-2.5 py-1 font-medium text-white hover:bg-[#b91c1c] disabled:opacity-50"
              >
                Delete
              </button>
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-end gap-2">
            {group && (
              <button type="button" onClick={() => setDeleting(true)} className="mr-auto text-xs font-medium text-[#b91c1c] hover:underline">
                Delete group
              </button>
            )}
            <button type="button" className={plain} onClick={onClose}>Cancel</button>
            <button type="submit" className={dark} disabled={action.busy || !name.trim()}>
              {group ? "Save" : "Create"}
            </button>
          </div>
        )}
      </form>
    </Dialog>
  );
}

const DEPTHS = [
  [1, "Building"],
  [2, "Building and floor"],
  [3, "Building, floor and area"],
] as const;

function AutoGroupDialog({
  devices,
  groups,
  actions,
  onClose,
}: {
  devices: SwitchDevice[];
  groups: SwitchGroup[];
  actions: GroupActions;
  onClose: () => void;
}) {
  const [depth, setDepth] = useState<number>(2);
  const action = useAction();
  const plans = useMemo(
    () => new Map(DEPTHS.map(([n]) => [n as number, planAutoGroups(devices, groups.map((g) => g.name), n)])),
    [devices, groups],
  );
  const plan = plans.get(depth)!;
  const placed = plan.moves.reduce((n, m) => n + m.deviceIds.length, 0);
  const grouped = devices.filter((d) => d.group).length;
  const notes = [
    grouped > 0 && `${grouped} already in a group: not touched.`,
    plan.alone > 0 && `${plan.alone} would be alone in a group: left out.`,
    plan.noPattern > 0 && `${plan.noPattern} with no pattern in the name: left out.`,
  ].filter(Boolean);
  return (
    <Dialog title="Auto group by switch name" onClose={onClose}>
      <fieldset className="space-y-1.5">
        <legend className="sr-only">How much of the name to use</legend>
        {DEPTHS.map(([n, text]) => {
          const p = plans.get(n)!;
          return (
            <label
              key={n}
              className={`flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-xs ${
                depth === n ? "border-[#0e0e10] bg-[#f0f0f1]" : "border-[#d7d7db] hover:bg-[#f5f5f6]"
              }`}
            >
              <input type="radio" name="depth" checked={depth === n} onChange={() => setDepth(n)} className="accent-[#0e0e10]" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-[#0e0e10]">{text}</span>
                {p.moves[0] && <span className="block truncate text-[11px] text-[#6e6a62]">like {p.moves[0].group}</span>}
              </span>
              <span className="tabular-nums text-[#54514b]">
                {p.moves.length} {p.moves.length === 1 ? "group" : "groups"}
              </span>
            </label>
          );
        })}
      </fieldset>
      {plan.moves.length > 0 ? (
        <ul key={depth} aria-label="Groups to fill" className="nodeus-stagger max-h-52 divide-y divide-[#d7d7db]/70 overflow-y-auto rounded-md border border-[#d7d7db] text-xs">
          {plan.moves.map((m) => (
            <li key={m.group} className="flex justify-between gap-3 px-3 py-1.5">
              <span className="truncate text-[#0e0e10]">{m.group}</span>
              <span className="tabular-nums text-[#6e6a62]">{m.deviceIds.length}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[#54514b]">Nothing to group.</p>
      )}
      {notes.length > 0 && <p className="text-[11px] leading-relaxed text-[#6e6a62]">{notes.join(" ")}</p>}
      <ActionError error={action.error} />
      <div className="flex justify-end gap-2">
        <button type="button" className={plain} onClick={onClose}>Cancel</button>
        <button
          type="button"
          className={dark}
          disabled={action.busy || placed === 0}
          onClick={async () => {
            if (await action.run(() => actions.move(plan.moves))) onClose();
          }}
        >
          Group {placed} {placed === 1 ? "switch" : "switches"}
        </button>
      </div>
    </Dialog>
  );
}

/** The groups as chips: click to filter, drop switches on one to move them. */
export function SwitchGroups({
  devices,
  groups,
  active,
  onPick,
  actions,
  onDrop,
}: {
  devices: SwitchDevice[];
  groups: SwitchGroup[];
  /** Group name, "" for no group, null for all */
  active: string | null;
  onPick: (group: string | null) => void;
  /** Absent for people who may only look */
  actions?: GroupActions;
  onDrop: (group: string | null, deviceIds: string[]) => void;
}) {
  const [dialog, setDialog] = useState<"new" | "edit" | "auto" | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const sizes = useMemo(() => {
    const n = new Map<string, number>();
    for (const d of devices) n.set(d.group ?? "", (n.get(d.group ?? "") ?? 0) + 1);
    return n;
  }, [devices]);
  const current = groups.find((g) => g.name === active);
  if (!actions && groups.length === 0) return null;

  const chip = (key: string, value: string | null, label: string, size: number) => {
    const drop = actions && value !== null;
    return (
      <button
        key={key}
        type="button"
        aria-pressed={active === value}
        onClick={() => onPick(active === value ? null : value)}
        onDragOver={(e: DragEvent) => {
          if (!drop || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
          e.preventDefault();
          setOver(key);
        }}
        onDragLeave={() => setOver(null)}
        onDrop={(e: DragEvent) => {
          setOver(null);
          if (!drop) return;
          e.preventDefault();
          onDrop(value || null, JSON.parse(e.dataTransfer.getData(DRAG_TYPE) || "[]") as string[]);
        }}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
          over === key
            ? "border-[#fcbd1c] bg-[#fffbeb] ring-2 ring-[#fcbd1c]/50"
            : active === value
              ? "border-[#0e0e10] bg-[#0e0e10] text-white"
              : "border-[#d7d7db] bg-white text-[#0e0e10] hover:bg-[#e9e9eb]"
        }`}
      >
        <span className="truncate">{label}</span>
        <span key={size} className="nodeus-rise tabular-nums opacity-60">{size}</span>
      </button>
    );
  };

  return (
    <section aria-label="Switch groups" className="space-y-3 rounded-lg border border-[#d7d7db] bg-white p-4 nodeus-card-depth">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold text-[#0e0e10]">Groups</h2>
        {actions && (
          <div className="flex flex-wrap gap-2">
            {current && (
              <button type="button" className={plain} onClick={() => setDialog("edit")}>
                <Pencil className="h-3 w-3" aria-hidden="true" />
                Edit group
              </button>
            )}
            <button type="button" className={plain} onClick={() => setDialog("new")}>
              <Plus className="h-3 w-3" aria-hidden="true" />
              New group
            </button>
            <button type="button" className={plain} onClick={() => setDialog("auto")}>
              <Wand2 className="h-3 w-3" aria-hidden="true" />
              Auto group
            </button>
          </div>
        )}
      </div>
      {groups.length > 0 ? (
        <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto p-0.5">
          {chip("all", null, "All", devices.length)}
          {chip("none", "", NO_GROUP, sizes.get("") ?? 0)}
          {groups.map((g) => chip(g.id, g.name, g.name, sizes.get(g.name) ?? 0))}
        </div>
      ) : (
        <p className="text-xs text-[#6e6a62]">No groups yet. Auto group makes them from the switch names.</p>
      )}
      {actions && (dialog === "new" || (dialog === "edit" && current)) && (
        <GroupDialog
          group={dialog === "edit" ? current : undefined}
          size={sizes.get(current?.name ?? "") ?? 0}
          actions={actions}
          onClose={() => setDialog(null)}
          onDone={(name) => {
            if (dialog === "edit") onPick(name);
            setDialog(null);
          }}
        />
      )}
      {actions && dialog === "auto" && (
        <AutoGroupDialog devices={devices} groups={groups} actions={actions} onClose={() => setDialog(null)} />
      )}
    </section>
  );
}
