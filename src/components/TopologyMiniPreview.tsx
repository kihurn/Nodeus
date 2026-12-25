import { buildTopology, countLine, isProblem } from "../services/topology";
import type { EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";

interface TopologyMiniPreviewProps {
  devices: SwitchDevice[];
  /** Opens the page on a group ("" is no group), or on everything */
  onOpenTopology: (group?: string) => void;
}

const MAX_GROUPS = 9;

const DOT: Partial<Record<EffectiveDeviceStatus, string>> = {
  down: "bg-[#dc2626] nodeus-beat nodeus-beat-fast",
  unreachable: "bg-[#6e6a62]",
  degraded: "bg-[#d97706] nodeus-beat",
  up: "bg-[#059669] nodeus-beat",
};

/** The core and the groups most in need of a look; the rest is one click away. */
export function TopologyMiniPreview({ devices, onOpenTopology }: TopologyMiniPreviewProps) {
  const cores = devices.filter((d) => d.role === "core");
  const problems = (list: SwitchDevice[]) => list.filter(isProblem).length;
  const groups = devices.some((d) => d.group)
    ? buildTopology(devices, {}, { limit: Infinity }).tiles.sort((a, b) => problems(b.devices) - problems(a.devices))
    : [];
  const shown = groups.length > MAX_GROUPS ? groups.slice(0, MAX_GROUPS - 1) : groups;
  const tile = "nodeus-lift min-w-0 rounded-lg border border-[#d7d7db] bg-white px-3 py-2 text-left transition-colors hover:border-[#6e6a62]";

  return (
    <div className="w-full space-y-2">
      {cores.length > 0 && (
        <button type="button" onClick={() => onOpenTopology()} className={`${tile} w-full`}>
          <span className="block truncate text-xs font-semibold text-[#0e0e10]">
            {cores.length === 1 ? cores[0].hostname : `${cores.length} core switches`}
          </span>
          <span className="block truncate text-[11px] text-[#54514b]">Core · {countLine(cores)}</span>
        </button>
      )}
      {groups.length === 0 && (
        <button type="button" onClick={() => onOpenTopology()} className={`${tile} w-full text-xs text-[#54514b]`}>
          Group your switches to see the topology
        </button>
      )}
      <div className="nodeus-stagger grid grid-cols-2 gap-2 sm:grid-cols-3">
        {shown.map((g) => (
          <button key={g.id} type="button" title={g.title} onClick={() => onOpenTopology(g.open?.group)} className={tile}>
            <span className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[g.status] ?? "bg-[#9a968e]"}`} aria-hidden="true" />
              <span className="truncate text-xs font-semibold text-[#0e0e10]">{g.title}</span>
            </span>
            <span className="block truncate text-[11px] text-[#54514b]">{countLine(g.devices)}</span>
          </button>
        ))}
        {shown.length < groups.length && (
          <button type="button" onClick={() => onOpenTopology()} className={`${tile} text-xs font-medium text-[#0e0e10]`}>
            {groups.length - shown.length} more groups
          </button>
        )}
      </div>
    </div>
  );
}
