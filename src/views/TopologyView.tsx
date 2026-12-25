import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, GitBranch, X } from "lucide-react";
import { NetworkDeviceIcon } from "../components/NetworkDeviceIcon";
import { useAppInfo } from "../components/AppContext";
import { GroupButtons, type GroupActions } from "../components/SwitchGroups";
import { UnreachableTracePanel } from "../components/UnreachableTracePanel";
import {
  buildSections,
  buildTopology,
  countLine,
  HERE,
  inScope,
  isProblem,
  NO_GROUP,
  placeSections,
  placeTiles,
  TILE,
  type LinkTone,
  type TopologyScope,
  type TopologyTile,
} from "../services/topology";
import { groupPath, withParents } from "../shared/switch-groups";
import type { SwitchGroup } from "../services/liveDataAdapter";
import type { AiGatewayConfig, EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";
import { ROLE_PLURAL_LABELS } from "../utils/hostnameParser";

interface TopologyViewProps {
  devices: SwitchDevice[];
  aiGateway: AiGatewayConfig;
  simulationActive: boolean;
  /** Group to open the page on */
  focusedGroup?: string | null;
  /** Absent in demo mode, where groups cannot change */
  groups?: SwitchGroup[];
  groupActions: GroupActions;
  onSelectDevice: (deviceId: string) => void;
}

const PAGE = 60;

const BAR: Array<[EffectiveDeviceStatus[], string]> = [
  [["down"], "bg-[#dc2626]"],
  [["unreachable"], "bg-[#6e6a62]"],
  [["degraded"], "bg-[#d97706]"],
  [["up"], "bg-[#059669]"],
  [["maintenance", "prepared", "unknown"], "bg-[#d7d7db]"],
];

const LINE: Record<LinkTone, { color: string; className: string }> = {
  group: { color: "#a8a29e", className: "nodeus-flow" },
  unknown: { color: "#6e6a62", className: "nodeus-flow" },
  up: { color: "#059669", className: "nodeus-flow" },
  degraded: { color: "#d97706", className: "nodeus-flow" },
  // Nothing flows over a broken link
  down: { color: "#dc2626", className: "nodeus-link-fault" },
};

function tileClasses(status: EffectiveDeviceStatus, selected: boolean): string {
  if (selected) return "border-[#0e0e10] ring-2 ring-[#fcbd1c]/50 bg-[#ffffff]";
  if (status === "down") return "border-red-300 bg-red-50 hover:border-red-400";
  if (status === "degraded") return "border-amber-300 bg-amber-50 hover:border-[#d97706]";
  if (status === "unreachable") return "border-[#c4c4ca] bg-[#e9e9eb] hover:border-[#6e6a62]";
  return "border-[#c4c4ca] bg-[#ffffff] hover:border-[#0e0e10]/50";
}

function StatusBar({ devices }: { devices: SwitchDevice[] }) {
  return (
    <span className="nodeus-bar-slide mt-1.5 flex h-1 gap-px overflow-hidden rounded-full" aria-hidden="true">
      {BAR.map(([states, color]) => {
        const n = devices.filter((d) => states.includes(d.effectiveStatus)).length;
        return n > 0 && <span key={color} className={`${color} min-w-1`} style={{ flexGrow: n, flexBasis: 0 }} />;
      })}
    </span>
  );
}

export function TopologyView({
  devices,
  aiGateway,
  simulationActive,
  focusedGroup,
  groups,
  groupActions,
  onSelectDevice,
}: TopologyViewProps) {
  const [scope, setScope] = useState<TopologyScope>(focusedGroup == null ? {} : { group: focusedGroup });
  const { canOperate } = useAppInfo();
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const canvasRef = useRef<HTMLDivElement>(null);

  const open = (next: TopologyScope) => {
    setScope(next);
    setLimit(PAGE);
    setSelectedId(null);
    setPointed(null);
  };

  const grouped = devices.some((d) => d.group);

  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [grouped]);

  const picture = useMemo(
    () => buildTopology(devices, scope, { problemsOnly, limit }),
    [devices, scope, problemsOnly, limit],
  );
  // Several cores: a section for each, on the first page only
  const sections = useMemo(
    () => (scope.group === undefined && scope.role === undefined ? buildSections(devices, { problemsOnly, limit }) : null),
    [devices, scope, problemsOnly, limit],
  );
  const { placed, links, strokes, tileWidth, height, boxes } = useMemo(
    () => (sections ? placeSections(sections, width) : { ...placeTiles(picture, width), boxes: [] }),
    [sections, picture, width],
  );
  const hidden = sections ? sections.hidden : picture.hidden;
  const problems = useMemo(
    () => devices.filter((d) => isProblem(d) && inScope(d, scope)).length,
    [devices, scope],
  );

  const selected = devices.find((d) => d.id === selectedId);
  const focus = pointed ?? selectedId;
  const lit = focus ? links.filter((l) => l.from === focus || l.to === focus) : [];

  const path: Array<{ label: string; scope: TopologyScope }> = [{ label: "Campus", scope: {} }];
  if (scope.group !== undefined) {
    for (const group of withParents(scope.group)) {
      path.push({ label: groupPath(group).pop() ?? NO_GROUP, scope: { group } });
    }
  }
  if (scope.role !== undefined) path.push({ label: ROLE_PLURAL_LABELS[scope.role], scope });

  const pick = (tile: TopologyTile) => {
    if (tile.open) open(tile.open);
    else if (tile.deviceId) setSelectedId(tile.deviceId === selectedId ? null : tile.deviceId);
  };

  if (!grouped) {
    return (
      <section className="nodeus-stagger space-y-4 rounded-lg border border-[#d7d7db] bg-white px-6 py-12 text-center nodeus-card-depth">
        <GitBranch className="mx-auto h-6 w-6 text-[#54514b]" aria-hidden="true" />
        <div className="mx-auto max-w-md space-y-1.5">
          <h2 className="text-sm font-semibold text-[#0e0e10]">Group your switches to see the topology</h2>
          <p className="text-xs leading-relaxed text-[#54514b]">
            The topology is drawn from your groups.{" "}
            {canOperate && groups
              ? "Auto group makes them from the switch names. You can change them later in Devices."
              : "Ask an engineer to make them in Devices."}
          </p>
        </div>
        {canOperate && groups && (
          <div className="flex flex-wrap justify-center gap-2">
            <GroupButtons devices={devices} groups={groups} actions={groupActions} />
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth px-3.5 py-2.5">
        <nav aria-label="Topology level" className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
          {path.map((step, i) => {
            const last = i === path.length - 1;
            return (
              <span key={i} className="inline-flex items-center gap-1">
                {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />}
                <button
                  type="button"
                  disabled={last}
                  aria-current={last ? "page" : undefined}
                  onClick={() => open(step.scope)}
                  className={`rounded px-1.5 py-0.5 ${
                    last ? "font-semibold text-[#0e0e10]" : "text-[#54514b] hover:bg-[#e9e9eb] hover:text-[#0e0e10]"
                  }`}
                >
                  {step.label}
                </button>
              </span>
            );
          })}
          <span className="ml-1 text-xs text-[#6e6a62]">
            {picture.total} {picture.total === 1 ? "device" : "devices"}
          </span>
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          {simulationActive && (
            <span className="rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800">
              Core Drop Simulation Active
            </span>
          )}
          <button
            type="button"
            aria-pressed={problemsOnly}
            onClick={() => {
              setProblemsOnly((v) => !v);
              setLimit(PAGE);
            }}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              problemsOnly
                ? "border-[#0e0e10] bg-[#0e0e10] text-white"
                : "border-[#c4c4ca] bg-[#ffffff] text-[#0e0e10] hover:bg-[#e9e9eb]"
            }`}
          >
            Problems only ({problems})
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        <div
          className={`rounded-lg border border-[#c4c4ca] bg-[#f0f0f1] py-5 ${selected ? "xl:col-span-8" : "xl:col-span-12"}`}
        >
          <div ref={canvasRef} className="relative" style={{ height }}>
            {width > 0 && (
              <>
                {boxes.map((b) => (
                  <section
                    key={b.key}
                    aria-label={b.title}
                    style={{ top: b.y, height: b.height }}
                    className="nodeus-fade-in absolute inset-x-1 rounded-lg border border-[#d7d7db] bg-[#f7f7f8] px-4 pt-2.5"
                  >
                    <p className="truncate text-xs text-[#6e6a62]">
                      <span className="font-semibold text-[#0e0e10]">{b.title}</span> · {b.note}
                    </p>
                  </section>
                ))}
                <svg key={JSON.stringify(scope)} width={width} height={height} className="nodeus-fade-in pointer-events-none absolute inset-0" aria-hidden="true">
                  {strokes.map((s) => (
                    <g key={s.key} fill="none" stroke={LINE[s.tone].color}>
                      <path d={s.d} stroke={boxes.length ? "#f7f7f8" : "#f0f0f1"} strokeWidth={4} />
                      {s.tone !== "group" && <path d={s.d} strokeWidth={1.5} strokeOpacity={0.25} />}
                      <path d={s.d} strokeWidth={s.tone === "group" ? 1.25 : 2} className={LINE[s.tone].className} />
                    </g>
                  ))}
                  {lit.map((l) => (
                    <path key={`${l.from}>${l.to}`} d={l.d} fill="none" stroke="#0e0e10" strokeWidth={2} />
                  ))}
                </svg>
                {placed.map(({ tile, x, y, row }) => (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => pick(tile)}
                    onMouseEnter={() => setPointed(tile.id)}
                    onMouseLeave={() => setPointed(null)}
                    onFocus={() => setPointed(tile.id)}
                    onBlur={() => setPointed(null)}
                    title={tile.title}
                    aria-pressed={tile.deviceId ? tile.deviceId === selectedId : undefined}
                    style={{ left: x, top: y, width: tileWidth, height: TILE.height, animationDelay: `${Math.min(row, 6) * 40}ms` }}
                    className={`nodeus-rise nodeus-lift absolute flex items-center gap-2.5 rounded-lg border px-2.5 text-left ${
                      tile.status === "down" ? "nodeus-alarm" : ""
                    } ${tileClasses(
                      tile.status,
                      tile.deviceId !== undefined && tile.deviceId === selectedId,
                    )}`}
                  >
                    <NetworkDeviceIcon kind={tile.kind} status={tile.status} size={28} />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`font-semibold leading-tight text-[#0e0e10] ${
                          tile.open ? "line-clamp-2 text-[13px]" : "block truncate font-mono text-[11px]"
                        }`}
                      >
                        {tile.title}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] leading-tight text-[#54514b]">
                        {tile.open ? countLine(tile.devices) : tile.subtitle}
                      </span>
                      {tile.open ? (
                        <StatusBar devices={tile.devices} />
                      ) : (
                        <span className="mt-0.5 block truncate text-[11px] leading-tight text-[#54514b]">
                          {countLine(tile.devices).replace(/^1 (.)/, (_, c: string) => c.toUpperCase())}
                        </span>
                      )}
                    </span>
                    {tile.open && tile.id !== HERE && <ChevronRight className="h-4 w-4 shrink-0 text-[#6e6a62]" aria-hidden="true" />}
                  </button>
                ))}
              </>
            )}
          </div>

          <div className="space-y-2 px-5 text-center text-xs text-[#54514b]">
            {placed.length === 0 && (
              <p className="py-10">{problemsOnly ? "No problems here." : "No switches here."}</p>
            )}
            {hidden > 0 && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + PAGE)}
                className="mt-4 rounded-md border border-[#c4c4ca] bg-[#ffffff] px-3 py-1.5 font-medium text-[#0e0e10] hover:bg-[#e9e9eb]"
              >
                Show more ({hidden} left)
              </button>
            )}
            {links.some((l) => l.tone === "group") && (
              <p className="pt-4">
                Thin grey lines only group things. Thick lines are real uplinks, as the switches report them.
              </p>
            )}
          </div>
        </div>

        {selected && (
          <div className="fixed inset-y-0 right-0 z-30 w-[min(24rem,100vw)] overflow-y-auto border-l border-[#c4c4ca] bg-[#f0f0f1] p-4 shadow-lg xl:sticky xl:inset-auto xl:top-4 xl:z-auto xl:col-span-4 xl:w-auto xl:self-start xl:border-0 xl:bg-transparent xl:p-0 xl:shadow-none">
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="inline-flex items-center gap-1 rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2 py-1 text-xs font-medium text-[#0e0e10] hover:bg-[#e9e9eb]"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Close
              </button>
            </div>
            <UnreachableTracePanel
              deviceId={selected.id}
              aiGateway={aiGateway}
              onInspectDevice={onSelectDevice}
              compact
            />
          </div>
        )}
      </div>
    </div>
  );
}
