import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Pencil, Plus, Wand2 } from "lucide-react";
import { ActionError, useAction } from "../hooks/useAction";
import type { SwitchGroup } from "../services/liveDataAdapter";
import { countLine, NO_GROUP } from "../services/topology";
import { groupPath, inGroup, parentGroup, planAutoGroups, SEP, type GroupMove } from "../shared/switch-groups";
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
  "inline-flex items-center gap-1.5 rounded-md border border-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-inset transition-colors disabled:opacity-50";
const dark =
  "inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors disabled:opacity-50";

/** The groups as a tree, for a select */
export function GroupOptions({ groups, prefix = "" }: { groups: SwitchGroup[]; prefix?: string }) {
  return groups.map((g) => {
    const path = groupPath(g.name);
    return (
      <option key={g.id} value={prefix + g.name}>
        {"\u2003".repeat(path.length - 1) + path[path.length - 1]}
      </option>
    );
  });
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal label={title} onClose={onClose} className="flex items-center justify-center bg-ink/35 p-4">
      <div className="nodeus-pop-in w-full max-w-md space-y-4 rounded-lg border border-strong bg-surface p-5 shadow-xl">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {children}
      </div>
    </Modal>
  );
}

/** Makes a group (and puts the given switches in it), or renames and deletes one. */
export function GroupDialog({
  group,
  groups,
  deviceIds = [],
  size = 0,
  actions,
  onDone,
  onClose,
}: {
  group?: SwitchGroup;
  groups: SwitchGroup[];
  deviceIds?: string[];
  size?: number;
  actions: GroupActions;
  onDone: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(groupPath(group?.name ?? "").pop() ?? "");
  const [parent, setParent] = useState(group ? parentGroup(group.name) : "");
  const within = group ? groups.filter((g) => g !== group && inGroup(g.name, group.name)).length : 0;
  const [deleting, setDeleting] = useState(false);
  const action = useAction();
  const run = async (work: () => Promise<void>) => {
    if (await action.run(work)) onDone();
  };
  return (
    <Dialog title={group ? "Edit group" : "New group"} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = [...groupPath(parent), ...groupPath(name)].join(SEP);
          void run(() => (group ? actions.rename(group.id, clean) : actions.create(clean, deviceIds)));
        }}
      >
        <label className="block space-y-1 text-xs font-medium text-ink">
          <span>Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={60}
            autoFocus
            className="w-full rounded-md border border-hairline bg-surface px-3 py-1.5 text-xs"
          />
        </label>
        <label className="block space-y-1 text-xs font-medium text-ink">
          <span>Inside</span>
          <select
            value={parent}
            onChange={(e) => setParent(e.target.value)}
            className="w-full rounded-md border border-hairline bg-surface px-3 py-1.5 text-xs"
          >
            <option value="">No other group</option>
            <GroupOptions groups={group ? groups.filter((g) => !inGroup(g.name, group.name)) : groups} />
          </select>
        </label>
        {deviceIds.length > 0 && (
          <p className="text-xs text-ink-soft">
            {deviceIds.length} selected {deviceIds.length === 1 ? "switch goes" : "switches go"} into it.
          </p>
        )}
        <ActionError error={action.error} />
        {group && deleting ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-down-ink">
            <span>
              Delete the group{within > 0 && ` and the ${within} inside it`}? Its {size}{" "}
              {size === 1 ? "switch goes" : "switches go"} to {parentGroup(group.name) || "no group"}.
            </span>
            <span className="flex gap-2">
              <button type="button" className={plain} onClick={() => setDeleting(false)}>Keep</button>
              <button
                type="button"
                disabled={action.busy}
                onClick={() => void run(() => actions.remove(group.id))}
                className="rounded-md bg-down px-2.5 py-1 font-medium text-white hover:bg-down-ink disabled:opacity-50"
              >
                Delete
              </button>
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-end gap-2">
            {group && (
              <button type="button" onClick={() => setDeleting(true)} className="mr-auto text-xs font-medium text-down-ink hover:underline">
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
  const [depth, setDepth] = useState<number>(3);
  const action = useAction();
  const plans = useMemo(
    () => new Map(DEPTHS.map(([n]) => [n as number, planAutoGroups(devices, groups.map((g) => g.name), n)])),
    [devices, groups],
  );
  const plan = plans.get(depth)!;
  const placed = plan.moves.reduce((n, m) => n + m.deviceIds.length, 0);
  const notes = [
    plan.kept > 0 && `${plan.kept} stay in the group they are in.`,
    plan.alone > 0 && `${plan.alone} with a building nobody shares: left out.`,
    plan.noPattern > 0 && `${plan.noPattern} with no pattern in the name: left out.`,
  ].filter(Boolean);
  return (
    <Dialog title="Auto group by switch name" onClose={onClose}>
      <fieldset className="space-y-1.5">
        <legend className="sr-only">How much of the name to use</legend>
        {DEPTHS.map(([n, text]) => {
          const p = plans.get(n)!;
          const example = p.tree.find((t) => groupPath(t.group).length === n);
          return (
            <label
              key={n}
              className={`flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-xs ${
                depth === n ? "border-ink bg-canvas" : "border-hairline hover:bg-subtle"
              }`}
            >
              <input type="radio" name="depth" checked={depth === n} onChange={() => setDepth(n)} className="accent-ink" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink">{text}</span>
                {example && <span className="block truncate text-[11px] text-ink-muted">like {example.group}</span>}
              </span>
              <span className="tabular-nums text-ink-soft">
                {p.tree.length} {p.tree.length === 1 ? "group" : "groups"}
              </span>
            </label>
          );
        })}
      </fieldset>
      {plan.moves.length > 0 ? (
        <ul key={depth} aria-label="Groups to fill" className="nodeus-stagger max-h-52 divide-y divide-hairline/70 overflow-y-auto rounded-md border border-hairline text-xs">
          {plan.tree.map((t) => {
            const path = groupPath(t.group);
            return (
              <li key={t.group} className="flex justify-between gap-3 px-3 py-1.5">
                <span
                  className={`truncate text-ink ${path.length === 1 ? "font-semibold" : ""}`}
                  style={{ paddingLeft: `${(path.length - 1) * 16}px` }}
                >
                  {path[path.length - 1]}
                </span>
                <span className="tabular-nums text-ink-muted">{t.size}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-ink-soft">Nothing to group.</p>
      )}
      {notes.length > 0 && <p className="text-[11px] leading-relaxed text-ink-muted">{notes.join(" ")}</p>}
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

/** New group and Auto group */
export function GroupButtons({ devices, groups, actions }: { devices: SwitchDevice[]; groups: SwitchGroup[]; actions: GroupActions }) {
  const [dialog, setDialog] = useState<"new" | "auto" | null>(null);
  const close = () => setDialog(null);
  return (
    <>
      <button type="button" className={plain} onClick={() => setDialog("new")}>
        <Plus className="h-3 w-3" aria-hidden="true" />
        New group
      </button>
      <button type="button" className={plain} onClick={() => setDialog("auto")}>
        <Wand2 className="h-3 w-3" aria-hidden="true" />
        Auto group
      </button>
      {dialog === "new" && <GroupDialog groups={groups} actions={actions} onClose={close} onDone={close} />}
      {dialog === "auto" && <AutoGroupDialog devices={devices} groups={groups} actions={actions} onClose={close} />}
    </>
  );
}

const DOT: Array<[SwitchDevice["effectiveStatus"], string]> = [
  ["down", "bg-down nodeus-beat nodeus-beat-fast"],
  ["unreachable", "bg-ink-muted"],
  ["degraded", "bg-warn"],
  ["up", "bg-up"],
];

/** A group in the table: opens and closes, takes dropped switches. */
export function GroupTableRow({
  group,
  depth,
  devices,
  before,
  after,
  open,
  picked,
  onToggle,
  onPick,
  onEdit,
  onDrop,
}: {
  /** Path, "" for no group */
  group: string;
  depth: number;
  devices: SwitchDevice[];
  /** Columns between the name and Status, and from Status on (0: Status is not shown) */
  before: number;
  after: number;
  open: boolean;
  picked: ReadonlySet<string>;
  onToggle: () => void;
  /** Absent for people who may only look, like the ones below */
  onPick?: (on: boolean) => void;
  onEdit?: () => void;
  onDrop?: (deviceIds: string[]) => void;
}) {
  const [over, setOver] = useState(false);
  const name = groupPath(group).pop() ?? NO_GROUP;
  const chosen = devices.filter((d) => picked.has(d.id)).length;
  const dot = DOT.find(([status]) => devices.some((d) => d.effectiveStatus === status))?.[1] ?? "bg-strong";
  const summary = devices.length ? countLine(devices) : "Empty";
  return (
    <tr
      onDragOver={(e) => {
        if (!onDrop || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!onDrop) return;
        e.preventDefault();
        onDrop(JSON.parse(e.dataTransfer.getData(DRAG_TYPE) || "[]") as string[]);
      }}
      onClick={onToggle}
      className={`cursor-pointer transition-colors ${
        over ? "bg-warn-soft shadow-[inset_0_0_0_2px_var(--color-gold)]" : depth === 0 ? "bg-subtle hover:bg-inset" : "hover:bg-canvas"
      }`}
    >
      {onPick && (
        <td className="w-0 py-2 pl-5" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            aria-label={`Select all in ${name}`}
            disabled={devices.length === 0}
            checked={chosen > 0 && chosen === devices.length}
            ref={(el) => {
              if (el) el.indeterminate = chosen > 0 && chosen < devices.length;
            }}
            onChange={(e) => onPick(e.target.checked)}
            className="ml-4 block accent-ink"
          />
        </td>
      )}
      <td colSpan={1 + before} className="py-2 pr-3" style={{ paddingLeft: 16 + depth * 20 }}>
        <button
          type="button"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          className="flex items-center gap-2 text-left"
        >
          <ChevronRight
            className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform duration-150 ${open ? "rotate-90" : ""}`}
            aria-hidden="true"
          />
          <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
          <span className={`text-ink ${depth === 0 ? "text-[13px] font-semibold" : "font-medium"}`}>{name}</span>
          <span className="tabular-nums text-ink-muted">{devices.length}</span>
          {after === 0 && <span className="text-[11px] text-ink-soft">{summary}</span>}
        </button>
      </td>
      {after > 0 && (
        <td colSpan={after} className="px-3 py-2 text-[11px] text-ink-soft">
          {summary}
        </td>
      )}
      <td className="px-3 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit group ${name}`}
            className="inline-flex items-center gap-1 rounded border border-hairline bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-soft hover:bg-inset"
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            Edit
          </button>
        )}
      </td>
    </tr>
  );
}
