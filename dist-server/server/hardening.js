export function createRateLimiter(options) {
    const buckets = new Map();
    const cleanupInterval = setInterval(() => {
        const cutoff = Date.now() - options.windowMs;
        for (const [key, bucket] of buckets) {
            bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
            if (bucket.timestamps.length === 0)
                buckets.delete(key);
        }
    }, Math.max(30_000, options.windowMs));
    if (typeof cleanupInterval.unref === "function") {
        cleanupInterval.unref();
    }
    return (req, res, next) => {
        const now = Date.now();
        const cutoff = now - options.windowMs;
        const key = options.keyFn
            ? options.keyFn(req)
            : `${options.label ?? "rl"}:${req.socket.remoteAddress ?? "unknown"}`;
        const existing = buckets.get(key) ?? { timestamps: [] };
        existing.timestamps = existing.timestamps.filter((ts) => ts > cutoff);
        if (existing.timestamps.length >= options.max) {
            const retryAfterSec = Math.max(1, Math.ceil((existing.timestamps[0] + options.windowMs - now) / 1000));
            res.setHeader("Retry-After", String(retryAfterSec));
            res.status(429).json({
                error: "rate_limited",
                message: "Too many requests. Please slow down and try again.",
            });
            return;
        }
        existing.timestamps.push(now);
        buckets.set(key, existing);
        next();
    };
}
export function noStoreApiHeaders(_req, res, next) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    next();
}
