const SECRET_FIELDS = ["community", "authname", "authpass", "cryptopass"];
export class SourceConfigError extends Error {
    missingKey;
    constructor(missingKey) {
        super(`not configured (${missingKey} missing)`);
        this.missingKey = missingKey;
    }
}
export class SourceHttpError extends Error {
    status;
    constructor(status) {
        super(`HTTP ${status}`);
        this.status = status;
    }
}
function pick(rows, fields) {
    return rows.map((r) => {
        const out = {};
        for (const k of fields)
            out[k] = r[k];
        return out;
    });
}
async function getJson(url, headers, optional = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
        const res = await fetch(url, {
            method: "GET",
            headers: { ...headers, Accept: "application/json" },
            signal: controller.signal,
        });
        if (!res.ok) {
            if (optional && (res.status === 400 || res.status === 404)) {
                return {};
            }
            throw new SourceHttpError(res.status);
        }
        const text = await res.text();
        return text ? JSON.parse(text) : {};
    }
    finally {
        clearTimeout(timer);
    }
}
export async function fetchLibreNMS() {
    const token = process.env.LIBRENMS_API_TOKEN;
    if (!token)
        throw new SourceConfigError("LIBRENMS_API_TOKEN");
    const base = (process.env.LIBRENMS_URL || "http://127.0.0.1:8000").replace(/\/+$/, "") + "/api/v0/";
    const auth = { "X-Auth-Token": token };
    const api = async (path, key, optional = true) => {
        const data = await getJson(base + path, auth, optional);
        return (Array.isArray(data[key]) ? data[key] : []);
    };
    const rawDevices = await api("devices", "devices", false);
    const secrets = new Set();
    for (const d of rawDevices) {
        for (const k of SECRET_FIELDS) {
            const val = d[k];
            if (val && String(val).length > 3)
                secrets.add(String(val));
        }
    }
    const scrub = (text) => {
        let s = typeof text === "string" ? text : String(text || "");
        for (const sec of secrets)
            s = s.split(sec).join("***");
        return s;
    };
    const rawEvents = await api("logs/eventlog?limit=300&sortorder=DESC", "logs");
    const events = pick(rawEvents, ["event_id", "datetime", "device_id", "type", "severity", "message"]).map((e) => ({
        ...e,
        message: scrub(e.message),
    }));
    const portCols = [
        "port_id",
        "device_id",
        "ifName",
        "ifAlias",
        "ifOperStatus",
        "ifAdminStatus",
        "ifSpeed",
        "ifPhysAddress",
        "deleted",
    ];
    const [ports, links, ips, alerts, rules, fdb, arp] = await Promise.all([
        api("ports?columns=" + portCols.join(","), "ports", false),
        api("resources/links", "links"),
        api("resources/ip/addresses", "ip_addresses"),
        api("alerts?state=1", "alerts"),
        api("rules", "rules"),
        api("resources/fdb", "ports_fdb"),
        api("resources/ip/arp/all", "arp"),
    ]);
    return {
        devices: pick(rawDevices, [
            "device_id",
            "hostname",
            "sysName",
            "ip",
            "status",
            "status_reason",
            "os",
            "version",
            "serial",
            "hardware",
            "uptime",
            "last_polled",
            "location",
            "disabled",
        ]),
        ports: pick(ports, portCols),
        links: pick(links, [
            "local_port_id",
            "local_device_id",
            "remote_port_id",
            "remote_device_id",
            "remote_hostname",
            "remote_port",
            "active",
        ]),
        ips: pick(ips, ["port_id", "ipv4_address", "ipv4_prefixlen"]),
        events,
        alerts: pick(alerts, [
            "id",
            "device_id",
            "hostname",
            "timestamp",
            "severity",
            "name",
            "state",
        ]),
        rules: rules.length,
        fdb: pick(fdb, ["port_id", "device_id", "mac_address", "vlan"]),
        arp: pick(arp, ["device_id", "mac_address", "ipv4_address"]),
    };
}
export async function fetchNetBox() {
    const key = process.env.NETBOX_SUPERUSER_API_KEY;
    const tok = process.env.NETBOX_SUPERUSER_API_TOKEN;
    if (!key)
        throw new SourceConfigError("NETBOX_SUPERUSER_API_KEY");
    if (!tok)
        throw new SourceConfigError("NETBOX_SUPERUSER_API_TOKEN");
    const base = (process.env.NETBOX_URL || "http://127.0.0.1:8001").replace(/\/+$/, "") + "/api/";
    const auth = { Authorization: `Bearer nbt_${key}.${tok}` };
    const allOf = async (path) => {
        const out = [];
        let offset = 0;
        while (true) {
            const page = await getJson(`${base}${path}?limit=1000&offset=${offset}`, auth);
            const results = (Array.isArray(page.results) ? page.results : []);
            out.push(...results);
            offset += results.length;
            if (!page.next || results.length === 0)
                return out;
        }
    };
    const getField = (obj, field = "name") => {
        if (obj && typeof obj === "object" && field in obj) {
            return obj[field];
        }
        return null;
    };
    const [places, rawDevices, rawInterfaces, rawCables] = await Promise.all([
        allOf("dcim/locations/"),
        allOf("dcim/devices/"),
        allOf("dcim/interfaces/"),
        allOf("dcim/cables/"),
    ]);
    const locMap = new Map();
    for (const x of places) {
        locMap.set(Number(x.id), [String(x.name), getField(x.parent)]);
    }
    const devices = rawDevices.map((d) => {
        const locId = getField(d.location, "id");
        const [loc, parent] = (locId != null ? locMap.get(locId) : undefined) ?? [null, null];
        const cf = d.custom_fields || {};
        const dt = d.device_type;
        return {
            id: Number(d.id),
            name: String(d.name),
            serial: String(d.serial || ""),
            os_version: String(cf.os_version || ""),
            role: getField(d.role, "slug"),
            vendor: getField(dt?.manufacturer),
            site: getField(d.site),
            site_id: getField(d.site, "id"),
            location_id: locId,
            building: parent || loc,
            floor: parent ? loc : null,
            ap_mac: String(cf.ap_mac || ""),
            uplink_switch: String(cf.uplink_switch || ""),
        };
    });
    const interfaces = rawInterfaces.map((i) => ({
        id: Number(i.id),
        device_id: Number(i.device.id),
        name: String(i.name),
        description: String(i.description || ""),
    }));
    const cables = [];
    for (const c of rawCables) {
        const terms = [
            ...(c.a_terminations || []),
            ...(c.b_terminations || []),
        ];
        const ends = terms
            .filter((t) => t.object_type === "dcim.interface")
            .map((t) => Number(t.object_id));
        if (ends.length === 2)
            cables.push({ id: Number(c.id), ends });
    }
    return {
        devices,
        interfaces,
        cables,
        locations: places.map((x) => ({
            id: Number(x.id),
            name: String(x.name),
            parent: getField(x.parent, "id"),
            site_id: getField(x.site, "id"),
        })),
    };
}
