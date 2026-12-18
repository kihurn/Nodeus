import type { NetBoxData } from "./model.js";
import { SourceHttpError } from "./sources.js";

async function callNetBox(
  method: "GET" | "PATCH",
  path: string,
  body?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const base = (process.env.NETBOX_URL || "http://127.0.0.1:8001").replace(/\/+$/, "") + "/api/";
  const token = `nbt_${process.env.NETBOX_SUPERUSER_API_KEY}.${process.env.NETBOX_SUPERUSER_API_TOKEN}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(base + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) throw new SourceHttpError(res.status);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } finally {
    clearTimeout(timer);
  }
}

export async function moveDevice(
  cached: NetBoxData | null,
  request: unknown,
  isLiveNetBox: boolean,
): Promise<[number, string | null]> {
  if (!cached) return [503, "NetBox is not connected"];
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return [400, "Expected device, location and expected"];
  }
  const reqObj = request as Record<string, unknown>;
  const keys = Object.keys(reqObj);
  if (
    keys.length !== 3 ||
    !keys.includes("device") ||
    !keys.includes("location") ||
    !keys.includes("expected")
  ) {
    return [400, "Expected device, location and expected"];
  }
  const deviceId = reqObj.device;
  const locationId = reqObj.location;
  const expected = reqObj.expected;
  if (!Number.isInteger(deviceId) || !Number.isInteger(locationId)) {
    return [400, "Ids must be numbers"];
  }

  const device = cached.devices.find((d) => d.id === deviceId);
  const location = cached.locations.find((x) => x.id === locationId);
  if (!device || !location || location.site_id !== device.site_id) {
    return [400, "Unknown device or location for its site"];
  }

  if (isLiveNetBox) {
    const path = `dcim/devices/${deviceId}/`;
    const current = await callNetBox("GET", path);
    const nowLoc = (current.location as { id?: number } | null | undefined)?.id ?? null;
    if (nowLoc !== expected) {
      return [409, "Someone else moved this device. Check where it is now."];
    }
    await callNetBox("PATCH", path, { location: locationId });
    return [200, null];
  }

  // Standalone in-memory mode: validate optimistic lock against cached NetBox data and update in place
  if ((device.location_id ?? null) !== (expected ?? null)) {
    return [409, "Someone else moved this device. Check where it is now."];
  }
  const parentLoc = location.parent != null ? cached.locations.find((l) => l.id === location.parent) : null;
  device.location_id = location.id;
  device.building = parentLoc ? parentLoc.name : location.name;
  device.floor = parentLoc ? location.name : null;
  return [200, null];
}
