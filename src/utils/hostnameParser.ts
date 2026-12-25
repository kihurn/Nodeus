import type {
  BuildingCode,
  CampusFloor,
  DeviceRole,
  ParseConfidence,
} from "../types/nodeus";

export const BUILDING_DIRECTORY: Record<BuildingCode, string> = {
  nb: "North Building",
  sb: "South Building",
  nub: "University Building",
  eb: "East Building",
  gc: "Graduate Center",
};

export const FLOOR_VALUES: CampusFloor[] = [
  "B2", "B1", "LG", "G", "M", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12",
];

const FLOOR_NAMES: Record<string, string> = { LG: "Lower Ground", G: "Ground" };

/** "Ground", "Lower Ground", "Level 2" */
export function floorLabel(floor: string | null | undefined): string {
  return floor ? (FLOOR_NAMES[floor] ?? `Level ${floor}`) : "No floor";
}

/** Short form for tight spots: "G", "LG", "L2" */
export function floorShort(floor: string | null | undefined): string {
  return !floor ? "—" : /^\d/.test(floor) ? `L${floor}` : floor;
}

export const ROLE_LABELS: Record<DeviceRole, string> = {
  router: "Router",
  firewall: "Firewall",
  load_balancer: "Load Balancer",
  core: "Core Switch",
  distribution: "Distribution",
  access: "Access Switch",
  wlc: "Wireless Ctrl",
  ap: "Access Point",
};

export const ROLE_PLURAL_LABELS: Record<DeviceRole, string> = {
  router: "Routers",
  firewall: "Firewalls",
  load_balancer: "Load Balancers",
  core: "Core Switches",
  distribution: "Distribution",
  access: "Access Switches",
  wlc: "WLCs",
  ap: "Access Points",
};

export interface ParsedDeviceName {
  buildingCode?: BuildingCode;
  building?: string;
  floor?: CampusFloor;
  room?: string;
  mapNodeId?: string;
  role: DeviceRole;
  confidence: ParseConfidence;
  reason: string;
}

const VALID_BUILDINGS = new Set<string>(Object.keys(BUILDING_DIRECTORY));
const VALID_FLOORS = new Set<string>(["lg", "g", "1", "2", "3", "4", "5"]);

function detectRoleFromSuffix(suffix: string | undefined, fallback: DeviceRole): DeviceRole {
  if (!suffix) return fallback;
  const s = suffix.toLowerCase();
  if (s.startsWith("rtr") || s.includes("router")) return "router";
  if (s.startsWith("fw") || s.includes("firewall")) return "firewall";
  if (s.startsWith("lb") || s.includes("adc")) return "load_balancer";
  if (s.startsWith("wlc") || s.includes("ctrl")) return "wlc";
  if (s.startsWith("ap")) return "ap";
  if (s.startsWith("core")) return "core";
  if (s.startsWith("dist")) return "distribution";
  return fallback;
}

/**
 * Deterministic parser for the uniform campus naming pattern:
 *   <building>-level_<floor>-<room>[-<type_or_index>]
 * Example:
 *   sb-level_2-idf_01        -> South Building, Level 2, SB-2IDF-01, mapNodeId sb:2
 *   nb-level_lg-mdf_01-fw    -> North Building, Level LG, NB-LGMDF-01, firewall
 *   nb-level_1-lh1a-ap_01    -> North Building, Level 1, NB-1LH1A, access point
 */
export function parseUniformHostname(
  rawHostname: string,
  hintRole: DeviceRole = "access",
): ParsedDeviceName {
  const clean = rawHostname.trim().toLowerCase();
  const fullMatch = /^([a-z]{2,4})-level_(lg|g|[1-5])-([a-z0-9_]+)(?:-([a-z0-9_]+))?$/.exec(
    clean,
  );

  if (fullMatch) {
    const [, bldg, fl, roomRaw, suffix] = fullMatch;
    if (VALID_BUILDINGS.has(bldg) && VALID_FLOORS.has(fl)) {
      const buildingCode = bldg as BuildingCode;
      const floor = fl.toUpperCase() as CampusFloor;
      const roomClean = roomRaw.replace(/_/g, "-").toUpperCase();
      const role = detectRoleFromSuffix(suffix, roomRaw.startsWith("mdf") && !suffix && hintRole === "core" ? "core" : hintRole);
      return {
        buildingCode,
        building: BUILDING_DIRECTORY[buildingCode],
        floor,
        room: `${buildingCode.toUpperCase()}-${floor}${roomClean}`,
        mapNodeId: `${buildingCode}:${floor}`,
        role,
        confidence: "exact",
        reason: `Exact match for ${BUILDING_DIRECTORY[buildingCode]} · ${floorLabel(floor)} · ${roomClean}`,
      };
    }
  }

  // Partial fallback: detect building prefix and optional floor token
  const bldgPrefixMatch = /^(nb|sb|nub|eb|gc)[-_]/.exec(clean);
  if (bldgPrefixMatch) {
    const buildingCode = bldgPrefixMatch[1] as BuildingCode;
    const floorTokenMatch = /(?:level[_-]|^|[-_])(lg|g|[1-5])(?:[-_]|$)/.exec(
      clean.slice(bldgPrefixMatch[0].length),
    );
    const floor = floorTokenMatch ? (floorTokenMatch[1].toUpperCase() as CampusFloor) : undefined;
    const role = detectRoleFromSuffix(clean.split("-").pop(), hintRole);
    return {
      buildingCode,
      building: BUILDING_DIRECTORY[buildingCode],
      floor,
      room: undefined,
      mapNodeId: floor ? `${buildingCode}:${floor}` : undefined,
      role,
      confidence: "partial",
      reason: floor
        ? `Matched building (${BUILDING_DIRECTORY[buildingCode]}) and ${floorLabel(floor)}; confirm room before approving`
        : `Matched building prefix (${buildingCode.toUpperCase()}); select floor and room`,
    };
  }

  return {
    role: detectRoleFromSuffix(clean, hintRole),
    confidence: "manual",
    reason: "Hostname does not match <building>-level_<floor>-<room>; assign location manually",
  };
}

export function buildUniformHostname(
  buildingCode: BuildingCode,
  floor: CampusFloor,
  room: string,
  role: DeviceRole,
  unitIndex = 1,
): string {
  const fl = floor.toLowerCase();
  const roomSlug = room
    .toLowerCase()
    .replace(new RegExp(`^${buildingCode}-?${fl}-?`, "i"), "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "idf_01";
  const base = `${buildingCode}-level_${fl}-${roomSlug}`;
  if (role === "router") return `${base}-rtr`;
  if (role === "firewall") return `${base}-fw`;
  if (role === "load_balancer") return `${base}-lb`;
  if (role === "wlc") return `${base}-wlc`;
  if (role === "ap") return `${base}-ap_${String(unitIndex).padStart(2, "0")}`;
  return base;
}
