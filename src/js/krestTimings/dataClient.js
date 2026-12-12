import { euclidDistUe } from "./coords.js";

export const defaultProfiles = {
    wheeled_fast: { roadSpeed: 22, offroadSpeed: 13, maxSpeed: 30 },
    wheeled_med: { roadSpeed: 16.5, offroadSpeed: 9.5, maxSpeed: 24 },
    tracked: { roadSpeed: 13, offroadSpeed: 8.5, maxSpeed: 20 },
    heli: { cruiseSpeed: 48, takeoffSec: 12, landingSec: 12 },
    boat: { waterSpeed: 14, maxSpeed: 20 }
};

export function buildGraph(data) {
    const { nodes, edges, cellSize = 50 } = data;
    if (data.schemaVersion !== 1 || !Number.isFinite(cellSize) || cellSize <= 0 ||
        !Array.isArray(nodes) || nodes.length % 2 || !Array.isArray(edges) || edges.length % 7) {
        throw new Error("Invalid timings graph");
    }
    const points = [];
    const cells = new Map();
    for (let i = 0; i < nodes.length; i += 2) {
        const x = nodes[i], y = nodes[i + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("Invalid node");
        const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
        if (!cells.has(col)) cells.set(col, new Map());
        const column = cells.get(col);
        if (!column.has(row)) column.set(row, []);
        column.get(row).push(points.length);
        points.push({ x, y, mask: 0, outMask: 0, inMask: 0 });
    }

    const offsets = new Int32Array(points.length + 1);
    let maxBaselineSpeed = 0, maxWaterDistanceRatio = 1;
    for (let i = 0; i < edges.length; i += 7) {
        const u = edges[i], v = edges[i + 1], dist = edges[i + 2];
        const fast = edges[i + 3], typical = edges[i + 4], mask = edges[i + 6];
        if (!Number.isInteger(u) || !Number.isInteger(v) || !points[u] || !points[v] ||
            ![dist, fast, typical].every(n => Number.isFinite(n) && n > 0) ||
            !Number.isInteger(mask) || mask < 1 || mask > 15) throw new Error("Invalid edge");
        offsets[u + 1]++;
        points[u].mask |= mask;
        points[u].outMask |= mask;
        points[v].mask |= mask;
        points[v].inMask |= mask;
        const displacement = euclidDistUe(points[u], points[v]);
        if (mask & 7) maxBaselineSpeed = Math.max(maxBaselineSpeed, displacement * 10 / Math.min(fast, typical));
        if (mask & 8) maxWaterDistanceRatio = Math.max(maxWaterDistanceRatio, displacement / dist);
    }
    for (let i = 1; i < offsets.length; i++) offsets[i] += offsets[i - 1];
    const next = offsets.slice();
    const outgoing = new Int32Array(edges.length / 7);
    for (let i = 0; i < edges.length; i += 7) outgoing[next[edges[i]]++] = i / 7;
    const records = Array.isArray(data.records)
        ? data.records.filter(r =>
            r && Number.isFinite(r.mainX) && Number.isFinite(r.mainY) &&
            Number.isFinite(r.flagX) && Number.isFinite(r.flagY) &&
            Number.isFinite(r.timeSec) && r.timeSec > 0 &&
            typeof r.profile === "string" && typeof r.driver === "string" && r.driver.length > 0 &&
            (!r.path || (Array.isArray(r.path) && r.path.length >= 4 && r.path.length % 2 === 0))
        )
        : [];
    return { points, cells, cellSize, edges, offsets, outgoing, maxBaselineSpeed, maxWaterDistanceRatio, records };
}

function validateManifest(data) {
    if (data.schemaVersion !== 1 || data.baselineProfile !== "wheeled_med" || !data.maps) throw new Error("Invalid manifest");
    for (const [profile, fields] of Object.entries(defaultProfiles)) {
        for (const key of Object.keys(fields)) {
            const value = data.profiles?.[profile]?.[key];
            if (!Number.isFinite(value) || (key.endsWith("Sec") ? value < 0 : value <= 0)) throw new Error("Invalid speed profile");
        }
        const scale = data.profiles?.[profile]?.paceScale;
        if (scale !== undefined && (!Number.isFinite(scale?.fast) || scale.fast <= 0 || !Number.isFinite(scale?.typical) || scale.typical <= 0)) {
            throw new Error("Invalid pace scale");
        }
    }
    if (data.hulls !== undefined) {
        if (!data.hulls || typeof data.hulls !== "object") throw new Error("Invalid hull speeds");
        for (const value of Object.values(data.hulls)) {
            if (!Number.isFinite(value) || value <= 0) throw new Error("Invalid hull speed");
        }
    }
    return data;
}

export function createDataClient(fetchFile = fetch) {
    const cache = new Map();
    let generation = 0;

    function cached(file, parse, init) {
        if (!cache.has(file)) {
            const request = (init ? fetchFile("/krest-timings/" + file, init) : fetchFile("/krest-timings/" + file)).then(response => {
                if (!response.ok) throw new Error("Timings data unavailable");
                return response.json();
            }).then(parse).catch(error => {
                cache.delete(file);
                throw error;
            });
            cache.set(file, request);
        }
        return cache.get(file);
    }

    return {
        invalidate() { generation++; },
        async load(mapName) {
            const request = ++generation;
            let profiles = defaultProfiles, hulls = null, graph = null, matches = 0, failed = false;
            try {
                const manifest = await cached("manifest.json", validateManifest, { cache: "no-cache" });
                if (generation !== request) return null;
                profiles = manifest.profiles;
                hulls = manifest.hulls || null;
                const entry = manifest.maps[mapName];
                if (entry) {
                    if (!/^maps\/[\w-]+\.v1\.json$/.test(entry.file)) throw new Error("Invalid graph file");
                    const version = typeof manifest.generatedAt === "string" && manifest.generatedAt
                        ? "?v=" + encodeURIComponent(manifest.generatedAt)
                        : "";
                    graph = await cached(entry.file + version, data => {
                        if (data.map !== mapName) throw new Error("Incorrect timings map");
                        return buildGraph(data);
                    });
                    matches = entry.matches;
                }
            } catch {
                failed = true;
            }
            return generation === request ? { profiles, hulls, graph, matches, failed } : null;
        }
    };
}
