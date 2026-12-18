import { useMemo, useState } from "react";
import { CheckCircle2, Filter, Search, Wrench, X } from "lucide-react";
import { AcknowledgeModal } from "../components/AcknowledgeModal";
import { DeviceInspectorDrawer } from "../components/DeviceInspectorDrawer";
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
import { formatRelativeTime } from "../utils/time";

interface DevicesViewProps {
  devices: SwitchDevice[];
  selectedBuildingCode: BuildingCode | null;
  selectedFloor: CampusFloor | null;
  selectedStatusFilter: DeviceStatus | "all";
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

const BUILDINGS: Array<{ code: BuildingCode; label: string }> = [
  { code: "nb", label: "North Building" },
  { code: "sb", label: "South Building" },
  { code: "nub", label: "University Building" },
  { code: "eb", label: "East Building" },
  { code: "gc", label: "Graduate Center" },
];

const FLOORS: CampusFloor[] = ["LG", "G", "1", "2", "3", "4", "5"];
const ROLES: DeviceRole[] = ["core", "distribution", "access", "ap"];

type FilterStatus = EffectiveDeviceStatus | "all";

export function DevicesView({
  devices,
  selectedBuildingCode,
  selectedFloor,
  selectedStatusFilter,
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
  const [roleFilter, setRoleFilter] = useState<DeviceRole | "all">("all");
  const [statusFilter, setStatusFilter] = useState<FilterStatus>(selectedStatusFilter);
  const [ackTarget, setAckTarget] = useState<SwitchDevice | null>(null);

  const effectiveBuilding = selectedBuildingCode ?? buildingFilter;
  const effectiveFloor = selectedFloor ?? floorFilter;
  const effectiveStatus: FilterStatus =
    selectedStatusFilter !== "all" ? selectedStatusFilter : statusFilter;

  const deviceById = useMemo(
    () => new Map(devices.map((d) => [d.id, d])),
    [devices],
  );

  const filteredDevices = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return devices.filter((d) => {
      if (effectiveBuilding !== "all" && d.location.buildingCode !== effectiveBuilding) return false;
      if (effectiveFloor !== "all" && d.location.floor !== effectiveFloor) return false;
      if (roleFilter !== "all" && d.role !== roleFilter) return false;
      if (effectiveStatus !== "all" && d.effectiveStatus !== effectiveStatus) return false;
      if (q) {
        const hay =
          `${d.hostname} ${d.ip} ${d.vendor} ${d.model} ${d.location.building} ${d.location.room}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, effectiveBuilding, effectiveFloor, roleFilter, effectiveStatus, searchText]);

  const activeDrawerDevice = useMemo(
    () => (selectedDeviceId ? devices.find((d) => d.id === selectedDeviceId) ?? null : null),
    [devices, selectedDeviceId],
  );

  const hasFilters = Boolean(
    searchText ||
      effectiveBuilding !== "all" ||
      effectiveFloor !== "all" ||
      roleFilter !== "all" ||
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

  const nowMs = Date.now();

  return (
    <div className="space-y-5">
      {/* Filter Toolbar */}
      <section
        aria-label="Filter switches"
        className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Filter className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span className="font-semibold text-slate-900">Switch Fleet Inventory</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-500">
              Showing {filteredDevices.length} of {devices.length} devices
            </span>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              <span>Clear filters</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter hostname, IP, model..."
              aria-label="Filter devices by text"
              className="w-full rounded-md border border-slate-200 bg-slate-50/75 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by building"
            value={effectiveBuilding}
            onChange={(e) => {
              if (selectedBuildingCode) onClearContext();
              setBuildingFilter(e.target.value as BuildingCode | "all");
            }}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-slate-400 focus:outline-none"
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
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-slate-400 focus:outline-none"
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
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as DeviceRole | "all")}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-slate-400 focus:outline-none"
          >
            <option value="all">All roles</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by effective status"
            value={effectiveStatus}
            onChange={(e) => {
              if (selectedStatusFilter !== "all") onClearContext();
              setStatusFilter(e.target.value as FilterStatus);
            }}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-slate-400 focus:outline-none"
          >
            <option value="all">All states</option>
            <option value="up">Up</option>
            <option value="degraded">Degraded</option>
            <option value="down">Down</option>
            <option value="unreachable">Unreachable (Parent Down)</option>
            <option value="maintenance">Maintenance</option>
          </select>
        </div>
      </section>

      {/* Switch Table */}
      <section
        aria-label="Devices table"
        className="rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden"
      >
        {filteredDevices.length === 0 ? (
          <div className="p-10 text-center space-y-2.5">
            <p className="text-sm font-medium text-slate-900">
              No switches match the current filters
            </p>
            <p className="text-xs text-slate-500">
              Adjust your building, floor, role, or status criteria to inspect devices.
            </p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              Reset all filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Device</th>
                  <th className="py-3 px-3">Location</th>
                  <th className="py-3 px-3">Status &amp; State</th>
                  <th className="py-3 px-3">RTT / Loss (30s)</th>
                  <th className="py-3 px-3">Last Ping</th>
                  <th className="py-3 px-3">Last SSH</th>
                  <th className="py-3 px-3 text-right">Ops</th>
                  <th className="py-3 px-4 text-right">SNMPv3</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredDevices.map((d) => {
                  const selected = d.id === selectedDeviceId;
                  const parent = d.uplinkParentId ? deviceById.get(d.uplinkParentId) : undefined;
                  const isAck = Boolean(d.acknowledgement?.acknowledged);
                  const isMaint = d.effectiveStatus === "maintenance";
                  const canAck =
                    (d.effectiveStatus === "down" || d.effectiveStatus === "degraded") &&
                    !isAck;

                  return (
                    <tr
                      key={d.id}
                      onClick={() => onSelectDeviceId(d.id)}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? "bg-sky-50/75"
                          : isAck || isMaint
                            ? "bg-slate-50/40 opacity-85 hover:bg-slate-50"
                            : "hover:bg-slate-50/90"
                      }`}
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {d.hostname}
                          </span>
                          <span className="font-mono text-[10px] capitalize text-slate-500">
                            {d.role}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {d.ip} · {d.vendor} {d.model}
                          {parent ? ` · ↑ ${parent.hostname}` : ""}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="text-slate-800">
                          {d.location.building} · L{d.location.floor}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{d.location.room}</div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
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
                        {d.unreachableParentHostname && (
                          <p className="mt-1 font-mono text-[10px] text-slate-500">
                            Suppressed by {d.unreachableParentHostname}
                          </p>
                        )}
                        {d.maintenance?.enabled && (
                          <p className="mt-1 font-mono text-[10px] text-slate-500">
                            {d.maintenance.durationLabel} — {d.maintenance.reason}
                          </p>
                        )}
                        {d.acknowledgement?.acknowledged && (
                          <p className="mt-1 text-[10px] text-slate-500 truncate max-w-[200px]">
                            {d.acknowledgement.owner}: {d.acknowledgement.note}
                          </p>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <MiniRttSparkline
                            points={d.ping.history24}
                            status={
                              d.effectiveStatus === "unreachable" ||
                              d.effectiveStatus === "maintenance"
                                ? "down"
                                : d.ping.status
                            }
                          />
                          <span className="font-mono text-[11px] tabular-nums text-slate-800">
                            {d.effectiveStatus === "maintenance"
                              ? "muted"
                              : d.ping.latencyMs !== null
                                ? `${d.ping.latencyMs} ms`
                                : "timeout"}
                            {d.effectiveStatus !== "maintenance" && d.ping.packetLossPct > 0 && (
                              <span className="ml-1 text-red-600 font-medium">
                                ({d.ping.packetLossPct}%)
                              </span>
                            )}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-3 font-mono text-[11px] tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                        {formatRelativeTime(d.ping.lastPolledAt, nowMs)}
                      </td>

                      <td className="py-3 px-3 font-mono text-[11px] tabular-nums whitespace-nowrap">
                        <span className="text-slate-800">
                          {formatRelativeTime(d.ssh.lastRoutinePollAt, nowMs)}
                        </span>
                        <span
                          className={`ml-1.5 text-[10px] ${
                            d.ssh.lastTriggerType === "manual_diagnostic"
                              ? "text-sky-700 font-medium"
                              : d.ssh.lastTriggerType === "event_ping_fail"
                                ? "text-amber-700 font-medium"
                                : "text-slate-400"
                          }`}
                        >
                          {d.ssh.lastTriggerType}
                        </span>
                      </td>

                      <td
                        className="py-3 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {canAck && (
                            <button
                              type="button"
                              onClick={() => setAckTarget(d)}
                              title="Acknowledge alert with owner & note"
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                            >
                              <CheckCircle2 className="h-3 w-3 text-slate-500" aria-hidden="true" />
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
                            title={
                              d.maintenance?.enabled
                                ? "End maintenance window"
                                : "Put device in 2h maintenance window"
                            }
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              d.maintenance?.enabled
                                ? "border-slate-300 bg-slate-200/70 text-slate-800"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            <Wrench className="h-3 w-3" aria-hidden="true" />
                            <span>{d.maintenance?.enabled ? "In Maint" : "Maint"}</span>
                          </button>
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right font-mono text-[11px] whitespace-nowrap">
                        {d.capabilities.snmpEnabled ? (
                          <span className="text-emerald-700 font-medium">v3 Active</span>
                        ) : (
                          <span className="text-slate-400">Off</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
