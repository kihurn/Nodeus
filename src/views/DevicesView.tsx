import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, Filter, Search, Wrench, X } from "lucide-react";
import { AcknowledgeModal } from "../components/AcknowledgeModal";
import { DeviceInspectorDrawer } from "../components/DeviceInspectorDrawer";
import { NetworkDeviceIcon } from "../components/NetworkDeviceIcon";
import { DeviceStateBadges, StatusLabel } from "../components/StatusLabel";
import { MiniRttSparkline } from "../components/TelemetryCharts";
import type {
  BuildingCode,
  CampusFloor,
  DeviceRole,
  DeviceStatus,
  EffectiveDeviceStatus,
  SwitchDevice,
} from "../types/nodeus";
import { BUILDING_DIRECTORY, ROLE_LABELS } from "../utils/hostnameParser";
import { formatRelativeTime } from "../utils/time";

interface DevicesViewProps {
  devices: SwitchDevice[];
  selectedBuildingCode: BuildingCode | null;
  selectedFloor: CampusFloor | null;
  selectedStatusFilter: DeviceStatus | "all";
  selectedRoleFilter?: DeviceRole | "all";
  selectedDeviceId: string | null;
  onSelectDeviceId: (deviceId: string | null) => void;
  onClearContext: () => void;
  onRunDiagnostic: (deviceId: string) => Promise<void>;
  onToggleDeviceSnmp: (deviceId: string, enabled: boolean) => Promise<void>;
  onAcknowledgeDevice: (deviceId: string, owner: string, note: string) => Promise<void>;
  onClearDeviceAck: (deviceId: string) => Promise<void>;
  onToggleDeviceMaintenance: (
    deviceId: string,
    enabled: boolean,
    durationLabel?: string,
    reason?: string,
  ) => Promise<void>;
}

const BUILDINGS: Array<{ code: BuildingCode; label: string }> = (
  Object.entries(BUILDING_DIRECTORY) as Array<[BuildingCode, string]>
).map(([code, label]) => ({ code, label }));

const FLOORS: CampusFloor[] = ["LG", "G", "1", "2", "3", "4", "5"];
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

type FilterStatus = EffectiveDeviceStatus | "all";
type SortField = "device" | "location" | "status" | "rtt" | "ping" | "ssh" | "snmp";
type SortDir = "asc" | "desc";

const STATUS_SORT_RANK: Record<EffectiveDeviceStatus, number> = {
  down: 0,
  degraded: 1,
  unreachable: 2,
  unknown: 3,
  maintenance: 4,
  up: 5,
};

export function DevicesView({
  devices,
  selectedBuildingCode,
  selectedFloor,
  selectedStatusFilter,
  selectedRoleFilter = "all",
  selectedDeviceId,
  onSelectDeviceId,
  onClearContext,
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
  const [focusedDeviceId, setFocusedDeviceId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<SortField>("status");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "rtt" ? "desc" : "asc");
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="h-3 w-3 text-[#6e6a62]/70 shrink-0" aria-hidden="true" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-[#21201e] shrink-0" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3 w-3 text-[#21201e] shrink-0" aria-hidden="true" />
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
          `${d.hostname} ${d.ip} ${d.role} ${d.vendor} ${d.model} ${d.location.building} ${d.location.room}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, effectiveBuilding, effectiveFloor, effectiveRole, effectiveStatus, searchText]);

  const sortedDevices = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const list = [...filteredDevices];
    list.sort((a, b) => {
      switch (sortField) {
        case "device":
          return a.hostname.localeCompare(b.hostname) * dir;
        case "location": {
          const la = `${a.location.building} ${a.location.floor} ${a.location.room}`;
          const lb = `${b.location.building} ${b.location.floor} ${b.location.room}`;
          return la.localeCompare(lb) * dir;
        }
        case "status": {
          const diff = (STATUS_SORT_RANK[a.effectiveStatus] - STATUS_SORT_RANK[b.effectiveStatus]) * dir;
          return diff !== 0 ? diff : a.hostname.localeCompare(b.hostname);
        }
        case "rtt": {
          const ra = a.ping.latencyMs ?? Number.POSITIVE_INFINITY;
          const rb = b.ping.latencyMs ?? Number.POSITIVE_INFINITY;
          return (ra - rb) * dir;
        }
        case "ping":
          return (Date.parse(a.ping.lastPolledAt) - Date.parse(b.ping.lastPolledAt)) * dir;
        case "ssh":
          return (Date.parse(a.ssh.lastRoutinePollAt) - Date.parse(b.ssh.lastRoutinePollAt)) * dir;
        case "snmp":
          return (Number(a.capabilities.snmpEnabled) - Number(b.capabilities.snmpEnabled)) * dir;
        default:
          return 0;
      }
    });
    return list;
  }, [filteredDevices, sortField, sortDir]);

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
      if (ackTarget) return;

      const key = e.key.toLowerCase();
      if (key === "j" || key === "k") {
        if (sortedDevices.length === 0) return;
        e.preventDefault();
        const currentId = focusedDeviceId ?? selectedDeviceId;
        const idx = currentId ? sortedDevices.findIndex((d) => d.id === currentId) : -1;
        const nextIdx =
          key === "j"
            ? idx < 0
              ? 0
              : Math.min(sortedDevices.length - 1, idx + 1)
            : idx < 0
              ? sortedDevices.length - 1
              : Math.max(0, idx - 1);
        const nextDev = sortedDevices[nextIdx];
        if (nextDev) {
          setFocusedDeviceId(nextDev.id);
          rowRefs.current[nextDev.id]?.scrollIntoView({ block: "nearest" });
        }
      } else if (e.key === "Enter" && focusedDeviceId && !selectedDeviceId) {
        e.preventDefault();
        onSelectDeviceId(focusedDeviceId);
      } else if (e.key === "Escape") {
        if (selectedDeviceId) {
          onSelectDeviceId(null);
        } else if (focusedDeviceId) {
          setFocusedDeviceId(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sortedDevices, focusedDeviceId, selectedDeviceId, onSelectDeviceId, ackTarget]);

  const nowMs = Date.now();

  return (
    <div className="space-y-4">
      <section
        aria-label="Filter devices"
        className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#54514b]">
            <Filter className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
            <span className="font-semibold text-[#21201e]">Network Inventory</span>
            <span className="text-[#c4c4ca]">·</span>
            <span className="font-mono tabular-nums text-[#6e6a62]">
              {filteredDevices.length} of {devices.length}
            </span>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#c4c4ca] bg-[#e9e9eb] px-2.5 py-1 text-xs font-medium text-[#21201e] hover:bg-[#d7d7db] transition-colors"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#6e6a62]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Hostname, IP, model..."
              aria-label="Filter devices by text"
              className="w-full rounded-md border border-[#d7d7db] bg-[#e9e9eb]/65 pl-8 pr-3 py-1.5 text-xs text-[#21201e] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/35"
            />
          </div>

          <select
            aria-label="Filter by building"
            value={effectiveBuilding}
            onChange={(e) => {
              if (selectedBuildingCode) onClearContext();
              setBuildingFilter(e.target.value as BuildingCode | "all");
            }}
            className="rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:outline-none"
          >
            <option value="all">All buildings</option>
            {BUILDINGS.map((b) => (
              <option key={b.code} value={b.code}>
                {b.label} ({b.code.toUpperCase()})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by floor"
            value={effectiveFloor}
            onChange={(e) => {
              if (selectedFloor) onClearContext();
              setFloorFilter(e.target.value as CampusFloor | "all");
            }}
            className="rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:outline-none"
          >
            <option value="all">All floors</option>
            {FLOORS.map((fl) => (
              <option key={fl} value={fl}>
                Level {fl}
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
            className="rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:outline-none"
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
            className="rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:outline-none"
          >
            <option value="all">All states</option>
            <option value="up">Up</option>
            <option value="degraded">Degraded</option>
            <option value="down">Down</option>
            <option value="unreachable">Unreachable</option>
            <option value="maintenance">Maintenance</option>
          </select>
        </div>
      </section>

      <section
        aria-label="Devices table"
        className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth overflow-hidden"
      >
        {filteredDevices.length === 0 ? (
          <div className="p-10 text-center space-y-2.5">
            <p className="text-sm font-semibold text-[#21201e]">No matching devices</p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-1 rounded-md bg-[#21201e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#d7d7db] bg-[#e9e9eb]/65 text-[11px] font-medium text-[#54514b]">
                  <th className="py-2.5 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort("device")}
                      className="inline-flex items-center gap-1 hover:text-[#21201e] transition-colors whitespace-nowrap"
                    >
                      <span>Device</span>
                      {renderSortIcon("device")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("location")}
                      className="inline-flex items-center gap-1 hover:text-[#21201e] transition-colors whitespace-nowrap"
                    >
                      <span>Location</span>
                      {renderSortIcon("location")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("status")}
                      className="inline-flex items-center gap-1 hover:text-[#21201e] transition-colors whitespace-nowrap"
                    >
                      <span>Status</span>
                      {renderSortIcon("status")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("rtt")}
                      className="inline-flex items-center gap-1 hover:text-[#21201e] transition-colors whitespace-nowrap"
                    >
                      <span>RTT / Loss</span>
                      {renderSortIcon("rtt")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("ping")}
                      className="inline-flex items-center gap-1 hover:text-[#21201e] transition-colors whitespace-nowrap"
                    >
                      <span>Ping</span>
                      {renderSortIcon("ping")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("ssh")}
                      className="inline-flex items-center gap-1 hover:text-[#21201e] transition-colors whitespace-nowrap"
                    >
                      <span>SSH</span>
                      {renderSortIcon("ssh")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort("snmp")}
                      className="inline-flex items-center gap-1 hover:text-[#21201e] transition-colors whitespace-nowrap"
                    >
                      <span>SNMPv3</span>
                      {renderSortIcon("snmp")}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#d7d7db]/60 text-xs">
                {sortedDevices.map((d) => {
                  const selected = d.id === selectedDeviceId;
                  const focused = d.id === focusedDeviceId && !selected;
                  const parent = d.uplinkParentId ? deviceById.get(d.uplinkParentId) : undefined;
                  const isAck = Boolean(d.acknowledgement?.acknowledged);
                  const isMaint = d.effectiveStatus === "maintenance";
                  const canAck =
                    (d.effectiveStatus === "down" || d.effectiveStatus === "degraded") && !isAck;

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
                          ? "bg-[#e9e9eb] shadow-[inset_2px_0_0_#21201e]"
                          : focused
                            ? "bg-[#f0f0f1] shadow-[inset_2px_0_0_#fcbd1c]"
                            : isAck || isMaint
                              ? "bg-[#e9e9eb]/40 opacity-85 hover:bg-[#e9e9eb]/70"
                              : "hover:bg-[#e9e9eb]/50"
                      }`}
                    >
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <NetworkDeviceIcon
                            kind={d.role}
                            status={d.effectiveStatus}
                            size={24}
                            selected={selected}
                          />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold text-[#21201e]">
                                {d.hostname}
                              </span>
                              <span className="rounded border border-[#d7d7db] bg-[#f0f0f1] px-1.5 py-0.5 text-[10px] font-medium text-[#54514b]">
                                {ROLE_LABELS[d.role]}
                              </span>
                            </div>
                            <div className="font-mono text-[10px] text-[#6e6a62]">
                              {d.ip} · {d.vendor} {d.model}
                              {parent ? ` · ↑ ${parent.hostname}` : ""}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="text-[#21201e]">
                          {d.location.building} · L{d.location.floor}
                        </div>
                        <div className="font-mono text-[10px] text-[#6e6a62]">{d.location.room}</div>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusLabel status={d.effectiveStatus} compact />
                          <DeviceStateBadges
                            effectiveStatus={d.effectiveStatus}
                            stateType={d.stateType}
                            retryCount={d.retryCount}
                            isFlapping={d.isFlapping}
                            acknowledged={isAck}
                          />
                        </div>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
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
                          <span className="font-mono text-[11px] tabular-nums text-[#21201e]">
                            {d.effectiveStatus === "maintenance"
                              ? "muted"
                              : d.effectiveStatus === "unknown"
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
                      </td>

                      <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums text-[#059669] whitespace-nowrap">
                        {formatRelativeTime(d.ping.lastPolledAt, nowMs)}
                      </td>

                      <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums text-[#54514b] whitespace-nowrap">
                        {formatRelativeTime(d.ssh.lastRoutinePollAt, nowMs)}
                      </td>

                      <td
                        className="py-2.5 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {canAck && (
                            <button
                              type="button"
                              onClick={() => setAckTarget(d)}
                              className="inline-flex items-center gap-1 rounded bg-[#21201e] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#36332f] transition-colors"
                            >
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              <span>Ack</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void onToggleDeviceMaintenance(
                                d.id,
                                !d.maintenance?.enabled,
                                "2h remaining",
                                "firmware upgrade",
                              )
                            }
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              d.maintenance?.enabled
                                ? "border-[#c4c4ca] bg-[#d7d7db] text-[#21201e]"
                                : "border-[#d7d7db] bg-[#ffffff] text-[#54514b] hover:bg-[#e9e9eb]"
                            }`}
                          >
                            <Wrench className="h-3 w-3" aria-hidden="true" />
                            <span>{d.maintenance?.enabled ? "In Maint" : "Maint"}</span>
                          </button>
                        </div>
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono text-[11px] whitespace-nowrap">
                        {d.capabilities.snmpEnabled ? (
                          <span className="text-[#059669] font-medium">v3 On</span>
                        ) : (
                          <span className="text-[#6e6a62]">Off</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {filteredDevices.length > 0 && (
          <div className="border-t border-[#d7d7db] bg-[#f5f5f6] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#6e6a62]">
            <span className="tabular-nums">
              {filteredDevices.length} {filteredDevices.length === 1 ? "device" : "devices"}
            </span>
            <span>J/K Navigate · ↵ Inspect · Esc Clear</span>
          </div>
        )}
      </section>

      <DeviceInspectorDrawer
        device={activeDrawerDevice}
        parentHostname={
          activeDrawerDevice?.uplinkParentId
            ? deviceById.get(activeDrawerDevice.uplinkParentId)?.hostname
            : undefined
        }
        onClose={() => onSelectDeviceId(null)}
        onRunDiagnostic={onRunDiagnostic}
        onToggleDeviceSnmp={onToggleDeviceSnmp}
        onAcknowledgeDevice={onAcknowledgeDevice}
        onClearDeviceAck={onClearDeviceAck}
        onToggleDeviceMaintenance={onToggleDeviceMaintenance}
      />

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
