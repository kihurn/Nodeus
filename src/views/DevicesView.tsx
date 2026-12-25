import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, Filter, GripVertical, Search, Wrench, X } from "lucide-react";
import { AcknowledgeModal } from "../components/AcknowledgeModal";
import { useAppInfo } from "../components/AppContext";
import { MaintenanceForm } from "../components/MaintenanceForm";
import { Modal } from "../components/Modal";
import { DRAG_TYPE, GroupButtons, GroupDialog, GroupOptions, GroupTableRow, type GroupActions } from "../components/SwitchGroups";
import { ActionError, useAction } from "../hooks/useAction";
import { ColumnEdge, ColumnsButton, useColumns } from "../components/DeviceColumns";
import { DeviceInspectorDrawer } from "../components/DeviceInspectorDrawer";
import { NetworkDeviceIcon } from "../components/NetworkDeviceIcon";
import { DeviceStateBadges, StatusLabel } from "../components/StatusLabel";
import { MiniRttSparkline } from "../components/TelemetryCharts";
import type { SwitchGroup } from "../services/liveDataAdapter";
import { compareGroups, groupRows, inGroup } from "../shared/switch-groups";
import type {
  BuildingCode,
  CampusFloor,
  DeviceRole,
  DeviceStatus,
  EffectiveDeviceStatus,
  SwitchDevice,
} from "../types/nodeus";
import { COLUMNS, widthOf, type ColumnChoice, type ColumnId } from "../utils/deviceColumns";
import { floorLabel, ROLE_LABELS } from "../utils/hostnameParser";
import { formatRelativeTime } from "../utils/time";
import { AccessPointsView } from "./AccessPointsView";

interface DevicesViewProps {
  devices: SwitchDevice[];
  /** Absent for the sample data */
  groups?: SwitchGroup[];
  groupActions: GroupActions;
  selectedBuildingCode: BuildingCode | null;
  selectedFloor: CampusFloor | null;
  selectedStatusFilter: DeviceStatus | "all";
  selectedRoleFilter?: DeviceRole | "all";
  selectedDeviceId: string | null;
  onSelectDeviceId: (deviceId: string | null) => void;
  onClearContext: () => void;
  onRunDiagnostic: (deviceId: string) => Promise<void>;
  onToggleDeviceSnmp: (deviceId: string, enabled: boolean) => Promise<void>;
  /** Live only */
  onRetireDevice?: (deviceId: string) => Promise<void>;
  onPlaceDevice?: (deviceId: string, role: DeviceRole, uplink: string | null) => Promise<void>;
  onAcknowledgeDevice: (deviceId: string, owner: string, note: string) => Promise<void>;
  onClearDeviceAck: (deviceId: string) => Promise<void>;
  onToggleDeviceMaintenance: (
    deviceId: string,
    enabled: boolean,
    hours?: number,
    reason?: string,
  ) => Promise<void>;
}

const ROLES: DeviceRole[] = [
  "router",
  "firewall",
  "load_balancer",
  "core",
  "distribution",
  "access",
  "wlc",
  "ap",
];

const PICK_WIDTH = 56;
const ACTIONS_WIDTH = 118;

/** Rows drawn at once: thousands make every click slow */
const PAGE = 200;

type FilterStatus = EffectiveDeviceStatus | "all";
type SortField = "device" | ColumnId;
type SortDir = "asc" | "desc";

interface CellInfo {
  uplink?: string;
  nowMs: number;
  /** The rows stand under their group */
  inGroups: boolean;
  choice: ColumnChoice;
}

const text = (value: string, mono = false) => (
  <div title={value} className={`truncate text-ink ${mono ? "font-mono text-[11px] font-medium" : ""}`}>
    {value || "—"}
  </div>
);

const CELLS: Record<ColumnId, (d: SwitchDevice, info: CellInfo) => ReactNode> = {
  location: (d, { inGroups, choice }) => (
    <>
      {text(d.location.building)}
      <div className="truncate text-[11px] font-medium text-ink-muted">
        {[floorLabel(d.location.floor), d.location.room].filter(Boolean).join(" · ")}
      </div>
      {d.group && !inGroups && choice.hidden.includes("group") && (
        <span className="mt-0.5 inline-block max-w-full truncate rounded-full border border-hairline bg-canvas px-1.5 py-0.5 text-[11px] font-medium text-ink-soft">
          {d.group}
        </span>
      )}
    </>
  ),
  status: (d) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusLabel status={d.effectiveStatus} compact />
      <DeviceStateBadges
        effectiveStatus={d.effectiveStatus}
        stateType={d.stateType}
        retryCount={d.retryCount}
        isFlapping={d.isFlapping}
        acknowledged={Boolean(d.acknowledgement?.acknowledged)}
      />
    </div>
  ),
  response: (d, { nowMs }) => (
    <>
      <div className="flex items-center gap-2">
        <MiniRttSparkline
          points={d.ping.history24}
          status={
            d.effectiveStatus === "unreachable" ||
            d.effectiveStatus === "maintenance"
              ? "down"
              : d.ping.status
          }
        />
        <span className="font-mono text-[11px] tabular-nums text-ink">
          {d.effectiveStatus === "maintenance"
            ? "muted"
            : d.effectiveStatus === "unknown" || d.effectiveStatus === "prepared" || d.effectiveStatus === "unreachable"
            ? "—"
            : d.ping.latencyMs !== null
              ? `${d.ping.latencyMs}ms`
              : "timeout"}
          {d.effectiveStatus !== "maintenance" && d.ping.packetLossPct > 0 && (
            <span className="ml-1 text-red-700 font-semibold">
              ({d.ping.packetLossPct}%)
            </span>
          )}
        </span>
      </div>
      <div className="truncate font-mono text-[11px] font-medium text-ink-muted">
        checked {formatRelativeTime(d.ping.lastPolledAt, nowMs)} · SSH{" "}
        {formatRelativeTime(d.ssh.lastRoutinePollAt, nowMs)}
      </div>
    </>
  ),
  address: (d) => text(d.ip, true),
  model: (d) => text(`${d.vendor} ${d.model}`.trim()),
  type: (d) => text(ROLE_LABELS[d.role]),
  uplink: (_, { uplink }) => text(uplink ?? "", true),
  group: (d) => text(d.group ?? ""),
  software: (d) => text(d.osVersion),
  pinged: (d, { nowMs }) => text(formatRelativeTime(d.ping.lastPolledAt, nowMs)),
  ssh: (d, { nowMs }) => text(formatRelativeTime(d.ssh.lastRoutinePollAt, nowMs)),
};

export function DevicesView({
  devices,
  groups: unsorted,
  groupActions,
  selectedBuildingCode,
  selectedFloor,
  selectedStatusFilter,
  selectedRoleFilter = "all",
  selectedDeviceId,
  onSelectDeviceId,
  onClearContext,
  onRetireDevice,
  onPlaceDevice,
  onRunDiagnostic,
  onToggleDeviceSnmp,
  onAcknowledgeDevice,
  onClearDeviceAck,
  onToggleDeviceMaintenance,
}: DevicesViewProps) {
  const [searchText, setSearchText] = useState("");
  const [buildingFilter, setBuildingFilter] = useState<BuildingCode | "all">(
    selectedBuildingCode ?? "all",
  );
  const [floorFilter, setFloorFilter] = useState<CampusFloor | "all">(selectedFloor ?? "all");
  const [roleFilter, setRoleFilter] = useState<DeviceRole | "all">(selectedRoleFilter);
  const [statusFilter, setStatusFilter] = useState<FilterStatus>(selectedStatusFilter);
  const [ackTarget, setAckTarget] = useState<SwitchDevice | null>(null);
  const [maintTarget, setMaintTarget] = useState<SwitchDevice | null>(null);
  const [focusedDeviceId, setFocusedDeviceId] = useState<string | null>(null);
  const { canOperate } = useAppInfo();
  const groups = useMemo(() => unsorted && [...unsorted].sort((a, b) => compareGroups(a.name, b.name)), [unsorted]);
  const [showAps, setShowAps] = useState(false);
  const [asList, setAsList] = useState(false);
  // Groups start closed, and open while a filter is on. This holds the ones the user turned around.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [askUngroup, setAskUngroup] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [newGroupFor, setNewGroupFor] = useState<string[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const canGroup = canOperate && groups !== undefined;
  const action = useAction();
  const buildings = useMemo(
    () => [...new Map(devices.map((d) => [d.location.buildingCode, d.location.building]))],
    [devices],
  );
  const floors = useMemo(() => [...new Set(devices.map((d) => d.location.floor))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [devices]);
  const [sortField, setSortField] = useState<SortField>("status");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [choice, setChoice] = useColumns();
  const shown = choice.order.filter((id) => !choice.hidden.includes(id));
  const statusAt = shown.includes("status") ? shown.indexOf("status") : shown.length;
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "response" ? "desc" : "asc");
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="h-3 w-3 text-ink-muted/70 shrink-0" aria-hidden="true" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-ink shrink-0" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3 w-3 text-ink shrink-0" aria-hidden="true" />
    );
  };

  const effectiveBuilding = selectedBuildingCode ?? buildingFilter;
  const effectiveFloor = selectedFloor ?? floorFilter;
  const effectiveRole = selectedRoleFilter !== "all" ? selectedRoleFilter : roleFilter;
  const effectiveStatus: FilterStatus =
    selectedStatusFilter !== "all" ? selectedStatusFilter : statusFilter;

  const deviceById = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);

  const filteredDevices = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return devices.filter((d) => {
      if (effectiveBuilding !== "all" && d.location.buildingCode !== effectiveBuilding) return false;
      if (effectiveFloor !== "all" && d.location.floor !== effectiveFloor) return false;
      if (effectiveRole !== "all" && d.role !== effectiveRole) return false;
      if (effectiveStatus !== "all" && d.effectiveStatus !== effectiveStatus) return false;
      if (q) {
        const hay =
          `${d.hostname} ${d.ip} ${d.role} ${d.vendor} ${d.model} ${d.location.building} ${d.location.room} ${d.group ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, effectiveBuilding, effectiveFloor, effectiveRole, effectiveStatus, searchText]);

  const sortedDevices = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const list = [...filteredDevices];
    const uplink = (d: SwitchDevice) => (d.uplinkParentId ? deviceById.get(d.uplinkParentId)?.hostname : undefined);
    const value = (d: SwitchDevice) => (sortField === "device" ? d.hostname : COLUMNS[sortField].sort(d, uplink(d)));
    list.sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const diff =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true });
      return diff * dir || a.hostname.localeCompare(b.hostname);
    });
    return list;
  }, [filteredDevices, sortField, sortDir, deviceById]);

  // Only what passes the filters can move, so no hidden switch goes along
  const pickedIds = sortedDevices.filter((d) => picked.has(d.id)).map((d) => d.id);
  const moveTo = async (group: string | null, deviceIds: string[]) => {
    if (deviceIds.length && (await action.run(() => groupActions.move([{ group, deviceIds }])))) setPicked(new Set());
  };

  const activeDrawerDevice = useMemo(
    () => (selectedDeviceId ? devices.find((d) => d.id === selectedDeviceId) ?? null : null),
    [devices, selectedDeviceId],
  );

  const hasFilters = Boolean(
    searchText ||
      effectiveBuilding !== "all" ||
      effectiveFloor !== "all" ||
      effectiveRole !== "all" ||
      effectiveStatus !== "all",
  );

  const inGroups = Boolean(groups?.length) && !asList;
  const toggleKey = (group: string) => `${hasFilters ? "filtered" : "all"}:${group}`;
  const isOpen = (group: string) => hasFilters !== toggled.has(toggleKey(group));
  const setOpen = (names: string[], open: boolean) => {
    const next = new Set(toggled);
    for (const name of names) {
      if (open === hasFilters) next.delete(toggleKey(name));
      else next.add(toggleKey(name));
    }
    setToggled(next);
  };
  const allRows = useMemo(
    () =>
      inGroups
        ? groupRows(sortedDevices, groups!.map((g) => g.name), isOpen, !hasFilters)
        : sortedDevices.map((device) => ({ device, depth: 0 })),
    // isOpen follows from toggled and hasFilters
    [inGroups, sortedDevices, groups, toggled, hasFilters],
  );
  const rows = useMemo(() => allRows.slice(0, limit), [allRows, limit]);
  const shownDevices = useMemo(() => rows.flatMap((r) => ("device" in r ? [r.device] : [])), [rows]);
  const groupNames = ["", ...(groups ?? []).map((g) => g.name)];
  const anyOpen = groupNames.some(isOpen);

  const handleResetFilters = () => {
    setSearchText("");
    setBuildingFilter("all");
    setFloorFilter("all");
    setRoleFilter("all");
    setStatusFilter("all");
    onClearContext();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      // A dialog is open, or Enter belongs to the focused button
      if (showAps || ackTarget || maintTarget || selectedDeviceId) return;
      if (e.key === "Enter" && (tag === "BUTTON" || tag === "A")) return;

      const key = e.key.toLowerCase();
      if (key === "j" || key === "k") {
        if (shownDevices.length === 0) return;
        e.preventDefault();
        const currentId = focusedDeviceId ?? selectedDeviceId;
        const idx = currentId ? shownDevices.findIndex((d) => d.id === currentId) : -1;
        const nextIdx =
          key === "j"
            ? idx < 0
              ? 0
              : Math.min(shownDevices.length - 1, idx + 1)
            : idx < 0
              ? shownDevices.length - 1
              : Math.max(0, idx - 1);
        const nextDev = shownDevices[nextIdx];
        if (nextDev) {
          setFocusedDeviceId(nextDev.id);
          rowRefs.current[nextDev.id]?.scrollIntoView({ block: "nearest" });
        }
      } else if (e.key === "Enter" && focusedDeviceId) {
        e.preventDefault();
        onSelectDeviceId(focusedDeviceId);
      } else if (e.key === "Escape") {
        setFocusedDeviceId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shownDevices, focusedDeviceId, selectedDeviceId, onSelectDeviceId, showAps, ackTarget, maintTarget]);

  const nowMs = Date.now();
  const resize = (id: ColumnId | "device") => (px?: number) => {
    const widths = { ...choice.widths };
    if (px === undefined) delete widths[id];
    else widths[id] = px;
    setChoice({ ...choice, widths });
  };
  const header = (id: ColumnId | "device", label: string) => (
    <th
      key={id}
      aria-sort={sortField === id ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
      className={`relative py-2.5 ${id === "device" ? "px-4" : "px-3"}`}
    >
      <button
        type="button"
        onClick={() => toggleSort(id)}
        className="flex max-w-full items-center gap-1 hover:text-ink transition-colors whitespace-nowrap"
      >
        <span className="truncate">{label}</span>
        {renderSortIcon(id)}
      </button>
      <ColumnEdge id={id} label={label} width={widthOf(choice, id)} onResize={resize(id)} />
    </th>
  );

  const tabs = groups && (
    <div role="group" aria-label="Kind of device" className="flex w-fit rounded-md border border-strong bg-inset p-0.5">
      {[false, true].map((v) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={showAps === v}
          onClick={() => setShowAps(v)}
          className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
            showAps === v ? "bg-surface text-ink shadow-sm" : "text-ink-soft hover:text-ink"
          }`}
        >
          {v ? "Access points" : "Switches"}
        </button>
      ))}
    </div>
  );
  const drawer = (
    <DeviceInspectorDrawer
      device={activeDrawerDevice}
      parentHostname={
        activeDrawerDevice?.uplinkParentId
          ? deviceById.get(activeDrawerDevice.uplinkParentId)?.hostname
          : undefined
      }
      onClose={() => onSelectDeviceId(null)}
      onRunDiagnostic={onRunDiagnostic}
      onRetire={onRetireDevice}
      onPlace={onPlaceDevice}
      devices={devices}
      onToggleDeviceSnmp={onToggleDeviceSnmp}
      onAcknowledgeDevice={onAcknowledgeDevice}
      onClearDeviceAck={onClearDeviceAck}
      onToggleDeviceMaintenance={onToggleDeviceMaintenance}
    />
  );
  if (tabs && showAps) {
    return (
      <div className="space-y-4">
        {tabs}
        <AccessPointsView devices={devices} onOpenDevice={onSelectDeviceId} />
        {drawer}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {tabs}
      <section
        aria-label="Filter devices"
        className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-ink-soft">
            <Filter className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            <span className="font-semibold text-ink">Network Inventory</span>
            <span className="text-strong">·</span>
            <span className="font-mono tabular-nums text-ink-muted">
              {filteredDevices.length} of {devices.length}
            </span>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-md border border-strong bg-inset px-2.5 py-1 text-xs font-medium text-ink hover:bg-hairline transition-colors"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Hostname, IP, model..."
              aria-label="Filter devices by text"
              className="w-full rounded-md border border-hairline bg-inset/65 pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:bg-surface"
            />
          </div>

          <select
            aria-label="Filter by building"
            value={effectiveBuilding}
            onChange={(e) => {
              if (selectedBuildingCode) onClearContext();
              setBuildingFilter(e.target.value as BuildingCode | "all");
            }}
            className="rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">All buildings</option>
            {buildings.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by floor"
            value={effectiveFloor}
            onChange={(e) => {
              if (selectedFloor !== null) onClearContext();
              setFloorFilter(e.target.value as CampusFloor | "all");
            }}
            className="rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">All floors</option>
            {floors.map((fl) => (
              <option key={fl} value={fl}>
                {floorLabel(fl)}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by role"
            value={effectiveRole}
            onChange={(e) => {
              if (selectedRoleFilter !== "all") onClearContext();
              setRoleFilter(e.target.value as DeviceRole | "all");
            }}
            className="rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">All types</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={effectiveStatus}
            onChange={(e) => {
              if (selectedStatusFilter !== "all") onClearContext();
              setStatusFilter(e.target.value as FilterStatus);
            }}
            className="rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">All states</option>
            <option value="up">Up</option>
            <option value="degraded">Degraded</option>
            <option value="down">Down</option>
            <option value="unknown">Not checked</option>
            <option value="prepared">Ready to deploy</option>
            <option value="unreachable">Unreachable</option>
            <option value="maintenance">Maintenance</option>
          </select>
        </div>
      </section>

      <ActionError error={action.error} />

      <section
        aria-label="Devices table"
        className="rounded-lg border border-hairline bg-surface nodeus-card-depth overflow-hidden"
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-hairline px-5 py-2.5">
          {groups?.length ? (
            <>
              <div role="group" aria-label="Show as" className="flex rounded-md border border-strong bg-inset p-0.5">
                {[false, true].map((v) => (
                  <button
                    key={String(v)}
                    type="button"
                    aria-pressed={asList === v}
                    onClick={() => setAsList(v)}
                    className={`rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                      asList === v ? "bg-surface text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    {v ? "List" : "Groups"}
                  </button>
                ))}
              </div>
              {inGroups && (
                <button
                  type="button"
                  onClick={() => setOpen(groupNames, !anyOpen)}
                  className="px-1 text-xs font-medium text-ink-soft hover:text-ink hover:underline"
                >
                  {anyOpen ? "Close all" : "Open all"}
                </button>
              )}
            </>
          ) : (
            canGroup && (
              <p className="text-xs text-ink-muted">No groups yet. Auto group makes them from the switch names.</p>
            )
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <ColumnsButton choice={choice} onChange={setChoice} />
            {canGroup && <GroupButtons devices={devices} groups={groups} actions={groupActions} />}
          </div>
        </div>
        {filteredDevices.length === 0 ? (
          <div className="p-10 text-center space-y-2.5">
            <p className="text-sm font-semibold text-ink">No matching devices</p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-1 rounded-md bg-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table
              className="w-full table-fixed text-left border-collapse"
              style={{
                minWidth:
                  PICK_WIDTH + ACTIONS_WIDTH + widthOf(choice, "device") + shown.reduce((sum, id) => sum + widthOf(choice, id), 0),
              }}
            >
              <colgroup>
                {canGroup && <col style={{ width: PICK_WIDTH }} />}
                <col style={{ width: widthOf(choice, "device") }} />
                {shown.map((id) => (
                  <col key={id} style={{ width: widthOf(choice, id) }} />
                ))}
                {/* Actions takes the room that is left */}
                <col />
              </colgroup>
              <thead>
                <tr className="border-b border-hairline bg-inset/65 text-[11px] font-medium text-ink-soft">
                  {canGroup && (
                    <th className="w-0 py-2.5 pl-5">
                      <input
                        type="checkbox"
                        aria-label={`Select all ${sortedDevices.length}`}
                        title={`Select all ${sortedDevices.length}`}
                        checked={pickedIds.length === sortedDevices.length}
                        ref={(el) => {
                          if (el) el.indeterminate = pickedIds.length > 0 && pickedIds.length < sortedDevices.length;
                        }}
                        onChange={(e) => setPicked(new Set(e.target.checked ? sortedDevices.map((d) => d.id) : []))}
                        className="ml-4 block accent-ink"
                      />
                    </th>
                  )}
                  {header("device", "Device")}
                  {shown.map((id) => header(id, COLUMNS[id].label))}
                  <th className="py-2.5 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline/60 text-xs">
                {rows.map((row) => {
                  if ("group" in row) {
                    const ids = row.devices.map((x) => x.id);
                    return (
                      <GroupTableRow
                        key={`group:${row.group}`}
                        group={row.group}
                        depth={row.depth}
                        before={statusAt}
                        after={shown.length - statusAt}
                        devices={row.devices}
                        open={row.open}
                        picked={picked}
                        onToggle={() => setOpen([row.group], !row.open)}
                        onPick={
                          canGroup
                            ? (on) => setPicked(new Set(on ? [...picked, ...ids] : [...picked].filter((id) => !ids.includes(id))))
                            : undefined
                        }
                        onEdit={canGroup && row.group ? () => setEditing(row.group) : undefined}
                        onDrop={canGroup ? (dropped) => void moveTo(row.group || null, dropped) : undefined}
                      />
                    );
                  }
                  const d = row.device;
                  const selected = d.id === selectedDeviceId;
                  const focused = d.id === focusedDeviceId && !selected;
                  const parent = d.uplinkParentId ? deviceById.get(d.uplinkParentId) : undefined;
                  const isAck = Boolean(d.acknowledgement?.acknowledged);
                  const isMaint = d.effectiveStatus === "maintenance";
                  const canAck =
                    canOperate && (d.effectiveStatus === "down" || d.effectiveStatus === "degraded") && !isAck;

                  return (
                    <tr
                      key={d.id}
                      ref={(el) => {
                        rowRefs.current[d.id] = el;
                      }}
                      onClick={() => {
                        setFocusedDeviceId(d.id);
                        onSelectDeviceId(d.id);
                      }}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? "bg-inset shadow-[inset_2px_0_0_var(--color-ink)]"
                          : focused
                            ? "bg-canvas shadow-[inset_2px_0_0_var(--color-gold)]"
                            : isAck || isMaint
                              ? "bg-inset/40 opacity-85 hover:bg-inset/70"
                              : "hover:bg-inset/50"
                      }`}
                    >
                      {canGroup && (
                        <td className="w-0 py-2.5 pl-5" onClick={(e) => e.stopPropagation()}>
                          <label
                            draggable
                            title="Drag to a group"
                            onDragStart={(e) => {
                              const ids = picked.has(d.id) ? pickedIds : [d.id];
                              e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            className="flex cursor-grab items-center gap-0.5"
                          >
                            <GripVertical className="h-3.5 w-3.5 text-faint" aria-hidden="true" />
                            <input
                              type="checkbox"
                              aria-label={`Select ${d.hostname}`}
                              checked={picked.has(d.id)}
                              onChange={(e) => {
                                const next = new Set(picked);
                                if (e.target.checked) next.add(d.id);
                                else next.delete(d.id);
                                setPicked(next);
                              }}
                              className="accent-ink"
                            />
                          </label>
                        </td>
                      )}
                      <td className="py-2.5 px-4" style={{ paddingLeft: 16 + row.depth * 20 }}>
                        <div className="flex items-center gap-2.5">
                          <NetworkDeviceIcon
                            kind={d.role}
                            status={d.effectiveStatus}
                            size={24}
                            selected={selected}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span title={d.hostname} className="truncate font-mono font-semibold text-ink">
                                {d.hostname}
                              </span>
                              {!choice.hidden.includes("name.type") && (
                                <span className="min-w-0 shrink-[99] truncate rounded border border-hairline bg-canvas px-1.5 py-0.5 text-[11px] font-medium text-ink-soft">
                                  {ROLE_LABELS[d.role]}
                                </span>
                              )}
                            </div>
                            {!choice.hidden.includes("name.address") && (
                              <div className="truncate font-mono text-[11px] font-medium text-ink-muted">
                                {d.ip} · {d.vendor} {d.model}
                              </div>
                            )}
                            {!choice.hidden.includes("name.uplink") && (
                              <div className="truncate font-mono text-[11px] font-medium text-ink-muted">
                                {parent ? `↑ ${parent.hostname}` : "no uplink recorded"}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {shown.map((id) => (
                        <td key={id} className="overflow-hidden py-2.5 px-3">
                          {CELLS[id](d, { uplink: parent?.hostname, nowMs, inGroups, choice })}
                        </td>
                      ))}

                      <td
                        className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {canAck && (
                            <button
                              type="button"
                              onClick={() => setAckTarget(d)}
                              className="inline-flex items-center gap-1 rounded bg-ink px-2 py-0.5 text-[11px] font-medium text-white hover:bg-ink-hover transition-colors"
                            >
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              <span>Ack</span>
                            </button>
                          )}
                          {canOperate && (
                          <button
                            type="button"
                            onClick={() =>
                              d.maintenance?.enabled
                                ? void action.run(() => onToggleDeviceMaintenance(d.id, false))
                                : setMaintTarget(d)
                            }
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              d.maintenance?.enabled
                                ? "border-strong bg-hairline text-ink"
                                : "border-hairline bg-surface text-ink-soft hover:bg-inset"
                            }`}
                          >
                            <Wrench className="h-3 w-3" aria-hidden="true" />
                            <span>{d.maintenance?.enabled ? "End maint" : "Maint"}</span>
                          </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {filteredDevices.length > 0 && (
          <div className="border-t border-hairline bg-subtle px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-ink-muted">
            <span className="tabular-nums">
              {filteredDevices.length} {filteredDevices.length === 1 ? "device" : "devices"}
            </span>
            {allRows.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + PAGE)}
                className="rounded-md border border-strong bg-surface px-3 py-1 font-sans text-xs font-medium text-ink hover:bg-inset"
              >
                Show more ({allRows.length - limit} left)
              </button>
            )}
            <span>J/K Navigate · ↵ Inspect · Esc Clear</span>
          </div>
        )}
      </section>

      {canGroup && pickedIds.length > 0 && (
        <div className="nodeus-dark nodeus-pop-in sticky bottom-4 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-3 rounded-lg border border-ink bg-ink px-4 py-2.5 text-xs text-white shadow-xl">
          <span className="tabular-nums">{pickedIds.length} selected</span>
          {sortedDevices.some((d) => d.group && picked.has(d.id)) && (
            <button
              type="button"
              disabled={action.busy}
              onBlur={() => setAskUngroup(false)}
              onClick={() => {
                // Many groups can disappear at once, so more than one switch asks again
                if (pickedIds.length > 1 && !askUngroup) return setAskUngroup(true);
                setAskUngroup(false);
                void moveTo(null, pickedIds);
              }}
              className={`rounded-md border px-2.5 py-1 font-medium disabled:opacity-50 ${
                askUngroup ? "border-down bg-down hover:bg-down-ink" : "border-ink-soft bg-ink-hover hover:border-white"
              }`}
            >
              {askUngroup ? `Really ungroup ${pickedIds.length}?` : "Ungroup"}
            </button>
          )}
          <select
            aria-label="Move to group"
            value=""
            disabled={action.busy}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "new") setNewGroupFor(pickedIds);
              else void moveTo(v.slice(2), pickedIds);
            }}
            className="max-w-56 rounded-md border border-ink-soft bg-ink-hover px-2 py-1 text-white"
          >
            <option value="" disabled>Move to…</option>
            <option value="new">New group…</option>
            <GroupOptions groups={groups} prefix="g:" />
          </select>
          <button type="button" onClick={() => setPicked(new Set())} className="font-medium text-hairline hover:text-white">
            Clear
          </button>
        </div>
      )}

      {editing !== null && groups?.some((g) => g.name === editing) && (
        <GroupDialog
          group={groups.find((g) => g.name === editing)}
          groups={groups}
          size={devices.filter((d) => inGroup(d.group, editing)).length}
          actions={groupActions}
          onClose={() => setEditing(null)}
          onDone={() => setEditing(null)}
        />
      )}

      {newGroupFor && (
        <GroupDialog
          deviceIds={newGroupFor}
          groups={groups ?? []}
          actions={groupActions}
          onClose={() => setNewGroupFor(null)}
          onDone={() => {
            setNewGroupFor(null);
            setPicked(new Set());
          }}
        />
      )}

      {drawer}

      {maintTarget && (
        <Modal
          label={`Maintenance for ${maintTarget.hostname}`}
          onClose={() => setMaintTarget(null)}
          className="flex items-center justify-center bg-ink/35 p-4"
        >
          <div className="nodeus-pop-in w-full max-w-md rounded-lg border border-strong bg-surface p-5 shadow-xl space-y-2">
            <p className="font-mono text-xs text-ink-muted">
              {maintTarget.hostname} ({maintTarget.ip})
            </p>
            <MaintenanceForm
              onStart={(hours, reason) => onToggleDeviceMaintenance(maintTarget.id, true, hours, reason)}
              onClose={() => setMaintTarget(null)}
            />
          </div>
        </Modal>
      )}

      {ackTarget && (
        <AcknowledgeModal
          targetLabel={`${ackTarget.hostname} (${ackTarget.ip})`}
          onConfirm={(owner, note) => onAcknowledgeDevice(ackTarget.id, owner, note)}
          onClose={() => setAckTarget(null)}
        />
      )}
    </div>
  );
}
