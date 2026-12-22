import fs from "node:fs";
import { createSeedData } from "./mockData.js";
import { build, } from "./model.js";
import { fetchLibreNMS, fetchNetBox, SourceConfigError, SourceHttpError } from "./sources.js";
function reason(err) {
    if (err instanceof SourceConfigError)
        return err.message;
    if (err instanceof SourceHttpError)
        return `HTTP ${err.status}`;
    if (err instanceof Error && err.name === "AbortError")
        return "timeout";
    if (err instanceof Error)
        return "unreachable";
    return "error";
}
export class Cache {
    stateFile;
    state = {};
    raw = {
        librenms: null,
        netbox: null,
    };
    status = {
        librenms: { ok: false, updated: null, error: "not fetched yet" },
        netbox: { ok: false, updated: null, error: "not fetched yet" },
    };
    view = null;
    liveSources = { librenms: false, netbox: false };
    seed = null;
    timer = null;
    constructor(stateFile) {
        this.stateFile = stateFile;
        if (stateFile && fs.existsSync(stateFile)) {
            try {
                this.state = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
            }
            catch (e) {
                console.error("state file unreadable, starting empty:", e);
            }
        }
    }
    getSeed() {
        if (!this.seed) {
            const fixturePath = process.env.NODEUS_FIXTURE;
            if (fixturePath && fs.existsSync(fixturePath)) {
                try {
                    this.seed = JSON.parse(fs.readFileSync(fixturePath, "utf-8"));
                    return this.seed;
                }
                catch (e) {
                    console.error("fixture file unreadable, falling back to default seed:", e);
                }
            }
            this.seed = createSeedData();
        }
        return this.seed;
    }
    async fetchSource(name) {
        if (process.env.NODEUS_FIXTURE) {
            this.liveSources[name] = false;
            if (name === "librenms")
                this.raw.librenms = this.raw.librenms ?? this.getSeed().librenms;
            else
                this.raw.netbox = this.raw.netbox ?? this.getSeed().netbox;
            this.status[name] = { ok: true, updated: Date.now() / 1000, error: null };
            return;
        }
        const configured = name === "librenms"
            ? Boolean(process.env.LIBRENMS_API_TOKEN)
            : Boolean(process.env.NETBOX_SUPERUSER_API_KEY && process.env.NETBOX_SUPERUSER_API_TOKEN);
        if (!configured || (this.raw[name] !== null && !this.liveSources[name])) {
            this.liveSources[name] = false;
            if (name === "librenms")
                this.raw.librenms = this.raw.librenms ?? this.getSeed().librenms;
            else
                this.raw.netbox = this.raw.netbox ?? this.getSeed().netbox;
            this.status[name] = { ok: true, updated: Date.now() / 1000, error: null };
            return;
        }
        this.liveSources[name] = true;
        try {
            if (name === "librenms")
                this.raw.librenms = await fetchLibreNMS();
            else
                this.raw.netbox = await fetchNetBox();
            this.status[name] = { ok: true, updated: Date.now() / 1000, error: null };
        }
        catch (e) {
            if (this.raw[name] === null) {
                // Initial boot with unreachable local lab tools: use in-memory Sunway seed data
                this.liveSources[name] = false;
                if (name === "librenms")
                    this.raw.librenms = this.getSeed().librenms;
                else
                    this.raw.netbox = this.getSeed().netbox;
                this.status[name] = { ok: true, updated: Date.now() / 1000, error: null };
                return;
            }
            const msg = reason(e);
            this.status[name] = { ...this.status[name], ok: false, error: msg };
            console.error(`${name}: ${msg}`, e);
        }
    }
    async refreshNetBox() {
        await this.fetchSource("netbox");
        this.publish();
    }
    async refresh() {
        await this.fetchSource("librenms");
        await this.fetchSource("netbox");
        this.publish();
    }
    publish() {
        const view = build(this.raw.librenms, this.raw.netbox, this.state);
        view.sources = {
            librenms: { ...this.status.librenms },
            netbox: { ...this.status.netbox },
        };
        this.view = view;
        if (this.stateFile) {
            try {
                const tmp = `${this.stateFile}.tmp`;
                fs.writeFileSync(tmp, JSON.stringify(this.state), "utf-8");
                fs.renameSync(tmp, this.stateFile);
            }
            catch (e) {
                console.error("failed to save state:", e);
            }
        }
    }
    start(seconds) {
        void this.refresh();
        if (this.timer)
            clearInterval(this.timer);
        this.timer = setInterval(() => {
            void this.refresh().catch((e) => console.error("refresh failed:", e));
        }, seconds * 1000);
    }
}
