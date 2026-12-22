import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CampusLatencyPoint,
  OverviewSummary,
  PingSamplePoint,
  SwitchDevice,
} from "../types/nodeus";

/**
 * ============================================================================
 * ISOLATED SIMULATED LIVE TELEMETRY STREAM (Presentation-Layer Overlay Only)
 * ============================================================================
 * Set `ENABLE_SIMULATED_LIVE = false` — or remove this file and its single
 * hook call in `src/App.tsx` — once connected to a real live collector stream.
 *
 * This hook NEVER mutates `src/data/*`, `src/services/*`, or backend records.
 * It only overlays realistic rolling jitter onto the display values passed
 * into the UI so charts, KPIs, and sparklines feel alive while testing.
 */
export const ENABLE_SIMULATED_LIVE = true;

const TICK_INTERVAL_MS = 2400;

interface SimulatedLiveResult {
  overview: OverviewSummary | null;
  devices: SwitchDevice[];
  isSimulated: boolean;
  tickCount: number;
  lastTickAt: number | null;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function formatShortTime(tsMs: number): string {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function useSimulatedLiveStream(
  baseOverview: OverviewSummary | null,
  baseDevices: SwitchDevice[],
  enabled: boolean = ENABLE_SIMULATED_LIVE,
): SimulatedLiveResult {
  const [tickCount, setTickCount] = useState(0);
  const [lastTickAt, setLastTickAt] = useState<number | null>(null);
  const [rollingLatency, setRollingLatency] = useState<CampusLatencyPoint[] | null>(null);
  const [deviceJitter, setDeviceJitter] = useState<
    Record<string, { latencyMs: number; lossPct: number; inMbpsDelta: number; outMbpsDelta: number }>
  >({});

  // Keep latest base data accessible without resetting the interval timer
  const baseDevicesRef = useRef(baseDevices);
  const baseOverviewRef = useRef(baseOverview);
  baseDevicesRef.current = baseDevices;
  baseOverviewRef.current = baseOverview;

  // Reset rolling series when switching back to a fresh baseline (e.g. simulation reset)
  useEffect(() => {
    if (!enabled) {
      setRollingLatency(null);
      setDeviceJitter({});
      return;
    }
    if (baseOverview && !rollingLatency) {
      setRollingLatency(baseOverview.latencySeries24h);
    }
  }, [enabled, baseOverview, rollingLatency]);

  useEffect(() => {
    if (!enabled || !baseOverview) return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      const devs = baseDevicesRef.current;

      // 1. Roll the campus latency & loss chart forward with smooth random walk
      setRollingLatency((prev) => {
        const source = prev && prev.length > 0 ? prev : baseOverviewRef.current?.latencySeries24h ?? [];
        if (source.length === 0) return source;
        const last = source[source.length - 1];
        const baseline = baseOverviewRef.current?.latencySeries24h;
        const anchorAvg =
          baseline && baseline.length > 0 ? baseline[baseline.length - 1].avgRttMs : last.avgRttMs;

        // Mean-reverting random walk so values stay realistic and never drift infinitely
        const drift = (anchorAvg - last.avgRttMs) * 0.25;
        const nextAvg = round1(clamp(last.avgRttMs + drift + (Math.random() - 0.48) * 1.9, 1.8, 32));
        const p95Spread = 4.2 + Math.random() * 6.8 + (Math.random() > 0.86 ? 4.5 : 0);
        const nextP95 = round1(clamp(nextAvg + p95Spread, nextAvg + 2.5, 48));
        const nextLoss =
          Math.random() > 0.78 ? round1(clamp(0.2 + Math.random() * 1.4, 0, 4.5)) : 0;

        const nextPoint: CampusLatencyPoint = {
          ts: new Date(now).toISOString(),
          label: formatShortTime(now),
          avgRttMs: nextAvg,
          p95RttMs: nextP95,
          lossPct: nextLoss,
        };

        return [...source.slice(1), nextPoint];
      });

      // 2. Apply subtle per-device jitter on active (up / degraded) nodes
      const nextJitter: Record<
        string,
        { latencyMs: number; lossPct: number; inMbpsDelta: number; outMbpsDelta: number }
      > = {};
      for (const dev of devs) {
        if (dev.effectiveStatus === "down" || dev.effectiveStatus === "unreachable" || dev.ping.latencyMs === null) {
          continue;
        }
        const baseLat = dev.ping.latencyMs;
        const spread = dev.effectiveStatus === "degraded" ? Math.max(2.5, baseLat * 0.22) : Math.max(0.4, baseLat * 0.14);
        const nextLat = round1(clamp(baseLat + (Math.random() - 0.48) * spread * 2, 0.4, 220));
        const nextLoss =
          dev.effectiveStatus === "degraded"
            ? round1(clamp(dev.ping.packetLossPct + (Math.random() - 0.45) * 2.2, 0.5, 25))
            : Math.random() > 0.94
              ? 0.2
              : 0;
        nextJitter[dev.id] = {
          latencyMs: nextLat,
          lossPct: nextLoss,
          inMbpsDelta: Math.round((Math.random() - 0.48) * 36),
          outMbpsDelta: Math.round((Math.random() - 0.48) * 28),
        };
      }
      setDeviceJitter(nextJitter);
      setTickCount((c) => c + 1);
      setLastTickAt(now);
    }, TICK_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [enabled, Boolean(baseOverview)]);

  const overlaidDevices = useMemo(() => {
    if (!enabled || tickCount === 0) return baseDevices;
    const isoNow = lastTickAt ? new Date(lastTickAt).toISOString() : new Date().toISOString();
    return baseDevices.map((dev) => {
      const jitter = deviceJitter[dev.id];
      if (!jitter) return dev;

      const nextPoint: PingSamplePoint = {
        ts: isoNow,
        latencyMs: jitter.latencyMs,
        lossPct: jitter.lossPct,
        status: dev.ping.status,
      };

      const nextHistory =
        dev.ping.history24.length > 0
          ? [...dev.ping.history24.slice(1), nextPoint]
          : dev.ping.history24;

      const nextSnmp = dev.snmp
        ? {
            ...dev.snmp,
            bandwidthInMbps: dev.snmp.bandwidthInMbps.map((v, idx, arr) =>
              idx === arr.length - 1 ? Math.max(8, v + jitter.inMbpsDelta) : v,
            ),
            bandwidthOutMbps: dev.snmp.bandwidthOutMbps.map((v, idx, arr) =>
              idx === arr.length - 1 ? Math.max(5, v + jitter.outMbpsDelta) : v,
            ),
          }
        : undefined;

      return {
        ...dev,
        ping: {
          ...dev.ping,
          latencyMs: jitter.latencyMs,
          packetLossPct: jitter.lossPct,
          history24: nextHistory,
          lastPolledAt: isoNow,
        },
        snmp: nextSnmp,
      };
    });
  }, [enabled, baseDevices, deviceJitter, tickCount, lastTickAt]);

  const overlaidOverview = useMemo(() => {
    if (!baseOverview) return null;
    if (!enabled || tickCount === 0 || !rollingLatency) return baseOverview;

    const latestAvg = rollingLatency[rollingLatency.length - 1]?.avgRttMs ?? baseOverview.avgRttMs;
    return {
      ...baseOverview,
      avgRttMs: latestAvg,
      latencySeries24h: rollingLatency,
      lastPollIso: lastTickAt ? new Date(lastTickAt).toISOString() : baseOverview.lastPollIso,
    };
  }, [enabled, baseOverview, rollingLatency, tickCount, lastTickAt]);

  return {
    overview: overlaidOverview,
    devices: overlaidDevices,
    isSimulated: enabled && tickCount > 0,
    tickCount,
    lastTickAt,
  };
}
