import type { DeviceRole, EffectiveDeviceStatus } from "../types/nodeus";

export type TopologyGlyphKind = DeviceRole | "wan" | "cluster";

interface NetworkDeviceIconProps {
  kind: TopologyGlyphKind;
  status?: EffectiveDeviceStatus | "healthy";
  size?: number;
  selected?: boolean;
  className?: string;
}

function getStroke(status?: EffectiveDeviceStatus | "healthy", selected?: boolean): string {
  if (selected) return "var(--color-ink)";
  if (status === "down") return "var(--color-down)";
  if (status === "degraded") return "var(--color-warn)";
  if (status === "unreachable" || status === "maintenance") return "var(--color-ink-muted)";
  return "var(--color-ink)";
}

function getFill(status?: EffectiveDeviceStatus | "healthy", selected?: boolean): string {
  if (selected) return "#fef3c7";
  if (status === "down") return "#fef2f2";
  if (status === "degraded") return "var(--color-warn-soft)";
  if (status === "unreachable" || status === "maintenance") return "var(--color-inset)";
  return "var(--color-surface)";
}

/**
 * Cisco Packet Tracer-inspired crisp vector hardware glyphs tuned for
 * the Warm Drafting Paper surface palette.
 */
export function NetworkDeviceIcon({
  kind,
  status = "up",
  size = 28,
  selected = false,
  className = "",
}: NetworkDeviceIconProps) {
  const stroke = getStroke(status, selected);
  const fill = getFill(status, selected);
  const accent = selected
    ? "var(--color-gold)"
    : status === "down"
      ? "var(--color-down)"
      : status === "degraded"
        ? "var(--color-warn)"
        : "var(--color-up)";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {kind === "wan" && (
        <>
          <path
            d="M9.5 24.5h17a5.5 5.5 0 0 0 .9-10.9A7.5 7.5 0 0 0 13 11.2 6 6 0 0 0 9.5 24.5Z"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <circle cx="14" cy="19" r="1.4" fill="var(--color-gold)" />
          <circle cx="18.5" cy="16.5" r="1.4" fill={accent} />
          <circle cx="22.5" cy="19.5" r="1.4" fill={stroke} />
        </>
      )}

      {kind === "router" && (
        <>
          <circle cx="18" cy="18" r="13.5" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <circle cx="18" cy="18" r="10.2" stroke={stroke} strokeWidth="0.7" strokeOpacity="0.22" />
          <path d="M18 9.5v5.5m0 0-2.5-2.2m2.5 2.2 2.5-2.2" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M18 26.5V21m0 0-2.5 2.2m2.5-2.2 2.5 2.2" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M9.5 18H15m0 0-2.2-2.2M15 18l-2.2 2.2" stroke={accent} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M26.5 18H21m0 0 2.2-2.2M21 18l2.2 2.2" stroke={accent} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}

      {kind === "firewall" && (
        <>
          <rect x="4" y="7.5" width="28" height="21" rx="2.5" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <path d="M4 14.5h28M4 21.5h28" stroke={stroke} strokeWidth="1.2" strokeOpacity="0.65" />
          <path d="M13 7.5v7M23 7.5v7M18 14.5v7M13 21.5v7M23 21.5v7" stroke={stroke} strokeWidth="1.2" strokeOpacity="0.65" />
          <rect x="5.5" y="9" width="6" height="4" fill="var(--color-gold)" fillOpacity="0.75" />
          <rect x="19.5" y="16" width="11" height="4" fill={accent} fillOpacity="0.32" />
        </>
      )}

      {kind === "load_balancer" && (
        <>
          <rect x="4.5" y="7" width="27" height="22" rx="3" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <circle cx="11" cy="18" r="2.2" fill="var(--color-gold)" stroke={stroke} strokeWidth="1.2" />
          <path d="M13.5 18h4l5-5.5m0 0h-3m3 0v3" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M17.5 18h6.5m0 0-2-2m2 2-2 2" stroke={accent} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M17.5 18l5 5.5m0 0h-3m3 0v-3" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}

      {kind === "core" && (
        <>
          <rect x="5" y="5" width="26" height="26" rx="3" fill={fill} stroke={stroke} strokeWidth="1.7" />
          <rect x="8.5" y="8.5" width="19" height="19" rx="1.5" stroke={stroke} strokeWidth="1" strokeOpacity="0.28" />
          <path d="M12 12l12 12M24 12L12 24" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
          <path d="M18 9v18M9 18h18" stroke={accent} strokeWidth="1.3" strokeLinecap="round" strokeOpacity="0.85" />
          <circle cx="18" cy="18" r="3.2" fill="var(--color-gold)" stroke={stroke} strokeWidth="1.3" />
        </>
      )}

      {kind === "distribution" && (
        <>
          <rect x="4" y="9" width="28" height="18" rx="2.5" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <path d="M9 15h11m0 0-2.4-2.4M20 15l-2.4 2.4" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M27 21H16m0 0 2.4-2.4M16 21l2.4 2.4" stroke={accent} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="26.5" cy="14" r="1.5" fill="var(--color-gold)" />
        </>
      )}

      {kind === "access" && (
        <>
          <rect x="3.5" y="11" width="29" height="14" rx="2.2" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <rect x="7" y="15.5" width="3.5" height="5" rx="0.6" stroke={stroke} strokeWidth="1.1" />
          <rect x="12" y="15.5" width="3.5" height="5" rx="0.6" stroke={stroke} strokeWidth="1.1" />
          <rect x="17" y="15.5" width="3.5" height="5" rx="0.6" stroke={stroke} strokeWidth="1.1" />
          <rect x="22" y="15.5" width="3.5" height="5" rx="0.6" fill={accent} fillOpacity="0.25" stroke={stroke} strokeWidth="1.1" />
          <circle cx="28.5" cy="18" r="1.7" fill={accent} />
        </>
      )}

      {kind === "wlc" && (
        <>
          <rect x="4" y="12" width="28" height="14" rx="2.2" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <path d="M13 12V9.5M23 12V9.5" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
          <path d="M15.5 7.5a3.5 3.5 0 0 1 5 0" stroke="var(--color-gold)" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M13.5 5.3a6.5 6.5 0 0 1 9 0" stroke={stroke} strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.55" />
          <circle cx="9.5" cy="19" r="1.6" fill={accent} />
          <circle cx="14.5" cy="19" r="1.6" fill="var(--color-gold)" />
          <path d="M20 19h8" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
        </>
      )}

      {kind === "ap" && (
        <>
          <circle cx="18" cy="21" r="4.5" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <circle cx="18" cy="21" r="1.6" fill={accent} />
          <path d="M12.2 15.2a8.2 8.2 0 0 1 11.6 0" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
          <path d="M8.5 11.5a13.4 13.4 0 0 1 19 0" stroke="var(--color-gold)" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M18 25.5v4.5" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
        </>
      )}

      {kind === "cluster" && (
        <>
          <rect x="8.5" y="5.5" width="22" height="17" rx="2.5" fill="var(--color-inset)" stroke={stroke} strokeWidth="1.2" strokeOpacity="0.55" />
          <rect x="6" y="8.5" width="22" height="17" rx="2.5" fill={fill} stroke={stroke} strokeWidth="1.4" strokeOpacity="0.82" />
          <rect x="3.5" y="11.5" width="22" height="17" rx="2.5" fill={fill} stroke={stroke} strokeWidth="1.6" />
          <path d="M8 17.5h13M8 22h8" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="21" cy="22" r="2.2" fill="var(--color-gold)" stroke={stroke} strokeWidth="1" />
        </>
      )}
    </svg>
  );
}
