import type { CampusLogEntry } from "../types/nodeus";

/** 12 ten-minute bars for the last 2 hours, oldest first. */
export function bucketEvents(logs: CampusLogEntry[], nowMs: number) {
  const buckets = Array.from({ length: 12 }, (_, idx) => ({
    label: `-${120 - idx * 10}m`,
    info: 0,
    warning: 0,
    critical: 0,
  }));
  logs.forEach((entry) => {
    const parsed = Date.parse(entry.timestamp.replace(" ", "T"));
    const ageMin = Number.isNaN(parsed) ? 5 : Math.max(0, (nowMs - parsed) / 60000);
    if (ageMin >= 120) return;
    buckets[11 - Math.floor(ageMin / 10)][entry.severity] += 1;
  });
  return buckets;
}
