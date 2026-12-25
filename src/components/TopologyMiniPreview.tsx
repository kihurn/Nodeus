import { countLine } from "../services/topology";
import type { BuildingCode, BuildingHealthSummary, SwitchDevice } from "../types/nodeus";

interface TopologyMiniPreviewProps {
  devices: SwitchDevice[];
  /** Worst first */
  buildings: BuildingHealthSummary[];
  onOpenTopology: () => void;
  onSelectBuilding: (buildingCode: BuildingCode) => void;
}

const MAX_BUILDINGS = 9;

const DOT: Record<BuildingHealthSummary["status"], string> = {
  down: "bg-[#dc2626] nodeus-beat nodeus-beat-fast",
  degraded: "bg-[#d97706] nodeus-beat",
  up: "bg-[#059669] nodeus-beat",
  unknown: "bg-[#9a968e]",
};

/** The core and the buildings most in need of a look; the rest is one click away. */
export function TopologyMiniPreview({
  devices,
  buildings,
  onOpenTopology,
  onSelectBuilding,
}: TopologyMiniPreviewProps) {
  const cores = devices.filter((d) => d.role === "core");
  const shown = buildings.length > MAX_BUILDINGS ? buildings.slice(0, MAX_BUILDINGS - 1) : buildings;
  const tile = "nodeus-lift min-w-0 rounded-lg border border-[#d7d7db] bg-white px-3 py-2 text-left transition-colors hover:border-[#6e6a62]";

  return (
    <div className="w-full space-y-2">
      {cores.length > 0 && (
        <button type="button" onClick={onOpenTopology} className={`${tile} w-full`}>
          <span className="block truncate text-xs font-semibold text-[#21201e]">
            {cores.length === 1 ? cores[0].hostname : `${cores.length} core switches`}
          </span>
          <span className="block truncate text-[11px] text-[#54514b]">Core · {countLine(cores)}</span>
        </button>
      )}
      <div className="nodeus-stagger grid grid-cols-2 gap-2 sm:grid-cols-3">
        {shown.map((b) => (
          <button
            key={b.buildingCode}
            type="button"
            title={b.building}
            onClick={() => onSelectBuilding(b.buildingCode)}
            className={tile}
          >
            <span className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[b.status]}`} aria-hidden="true" />
              <span className="truncate text-xs font-semibold text-[#21201e]">{b.building}</span>
            </span>
            <span className="block truncate text-[11px] text-[#54514b]">
              {countLine(devices.filter((d) => d.location.buildingCode === b.buildingCode))}
            </span>
          </button>
        ))}
        {shown.length < buildings.length && (
          <button type="button" onClick={onOpenTopology} className={`${tile} text-xs font-medium text-[#21201e]`}>
            {buildings.length - shown.length} more buildings
          </button>
        )}
      </div>
    </div>
  );
}
