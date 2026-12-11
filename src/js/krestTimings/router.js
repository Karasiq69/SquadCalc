import { euclidDistUe } from "./coords.js";

const MAX_SNAP_DIST = 250;
const DIR_SNAP_BIAS = 35;
const SWIM_SPEED = 4.5;
const RECORD_MAIN_RADIUS = 250;
const RECORD_FLAG_RADIUS = 100;
const MAX_RECORD_ROUTE_RATIO = 1.35;

export function matchRolloutRecord(records, { startUe, endUe, vehicleClass, fromMain }, routeResult = null) {
    if (!fromMain || !records?.length || !startUe || !endUe || !vehicleClass?.profile) return null;
    const maxTimeSec = routeResult && !routeResult.isEstimate && Number.isFinite(routeResult.travelSec)
        ? routeResult.travelSec * MAX_RECORD_ROUTE_RATIO
        : Infinity;
    const better = (current, record, flagDist) =>
        !current || record.timeSec < current.record.timeSec || (record.timeSec === current.record.timeSec && flagDist < current.flagDist);
    let bestExact = null, bestAny = null;
    for (const record of records) {
        if (record.profile !== vehicleClass.profile) continue;
        if (record.timeSec > maxTimeSec) continue;
        if (euclidDistUe(startUe, { x: record.mainX, y: record.mainY }) > RECORD_MAIN_RADIUS) continue;
        const flagDist = euclidDistUe(endUe, { x: record.flagX, y: record.flagY });
        if (flagDist > RECORD_FLAG_RADIUS) continue;
        if (vehicleClass.hull && record.hull === vehicleClass.hull && better(bestExact, record, flagDist)) {
            bestExact = { record, flagDist };
        }
        if (better(bestAny, record, flagDist)) {
            bestAny = { record, flagDist };
        }
    }
    return (bestExact || bestAny)?.record ?? null;
}

export function findNearestNode(graph, point, mask, dirKey = "mask") {
    const size = graph.cellSize;
    const cx = Math.floor(point.x / size), cy = Math.floor(point.y / size);
    let nearest = -1, best = MAX_SNAP_DIST ** 2;
    let dirNearest = -1, dirBest = MAX_SNAP_DIST ** 2;
    function visit(x, y) {
        const ids = graph.cells.get(x)?.get(y);
        if (!ids) return;
        for (const id of ids) {
            const node = graph.points[id];
            if (!(node.mask & mask)) continue;
            const d = (node.x - point.x) ** 2 + (node.y - point.y) ** 2;
            if (d < best || (d === best && (nearest < 0 || id < nearest))) {
                nearest = id;
                best = d;
            }
            if (dirKey !== "mask" && (node[dirKey] & mask) && (d < dirBest || (d === dirBest && (dirNearest < 0 || id < dirNearest)))) {
                dirNearest = id;
                dirBest = d;
            }
        }
    }
    const maxRing = Math.ceil(MAX_SNAP_DIST / size);
    for (let r = 0; r <= maxRing; r++) {
        const left = cx - r, right = cx + r, top = cy - r, bottom = cy + r;
        for (let x = left; x <= right; x++) {
            visit(x, top);
            if (r) visit(x, bottom);
        }
        for (let y = top + 1; y < bottom; y++) {
            visit(left, y);
            visit(right, y);
        }
        const outside = Math.min(point.x - left * size, (right + 1) * size - point.x,
            point.y - top * size, (bottom + 1) * size - point.y);
        const limit = dirKey !== "mask" && nearest >= 0 && !(graph.points[nearest][dirKey] & mask)
            ? (Math.sqrt(best) + DIR_SNAP_BIAS) ** 2
            : best;
        if (outside * outside > limit) break;
    }
    if (dirKey !== "mask" && nearest >= 0 && !(graph.points[nearest][dirKey] & mask) &&
        dirNearest >= 0 && Math.sqrt(dirBest) <= Math.sqrt(best) + DIR_SNAP_BIAS) {
        return dirNearest;
    }
    return nearest;
}

class Frontier {
    constructor(capacity) {
        this.ids = new Int32Array(capacity);
        this.priorities = new Float64Array(capacity);
        this.length = 0;
    }

    push(id, priority) {
        let i = this.length++;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (this.priorities[parent] <= priority) break;
            this.ids[i] = this.ids[parent];
            this.priorities[i] = this.priorities[parent];
            i = parent;
        }
        this.ids[i] = id;
        this.priorities[i] = priority;
    }

    pop() {
        const first = this.ids[0];
        const end = --this.length, last = this.ids[end], priority = this.priorities[end];
        let i = 0;
        while (2 * i + 1 < end) {
            let child = 2 * i + 1;
            if (child + 1 < end && this.priorities[child + 1] < this.priorities[child]) child++;
            if (priority <= this.priorities[child]) break;
            this.ids[i] = this.ids[child];
            this.priorities[i] = this.priorities[child];
            i = child;
        }
        this.ids[i] = last;
        this.priorities[i] = priority;
        return first;
    }
}

const searches = new WeakMap();
const penalties = [1, 2.4, 4.5];

function workspace(graph) {
    if (!searches.has(graph)) {
        const n = graph.points.length;
        searches.set(graph, {
            costs: new Float64Array(n), closed: new Uint8Array(n),
            parentNode: new Int32Array(n), parentEdge: new Int32Array(n),
            usage: new Uint8Array(graph.outgoing.length),
            // Each settled node relaxes its outgoing edges once.
            frontier: new Frontier(graph.outgoing.length + 1)
        });
    }
    return searches.get(graph);
}

function findPath(graph, start, end, groundMask, waterSpeed, roadScale, pace, maxSpeed, usage) {
    const { costs, closed, parentNode, parentEdge, frontier } = workspace(graph);
    const { points, edges, offsets, outgoing } = graph;
    const target = points[end];
    const timeOffset = pace === "fast" ? 3 : 4;
    closed.fill(0);
    costs.fill(Infinity);
    costs[start] = 0;
    frontier.length = 0;
    frontier.push(start, 0);
    while (frontier.length) {
        const id = frontier.pop();
        if (closed[id]) continue;
        if (id === end) {
            const path = [];
            for (let v = end; v !== start; v = parentNode[v]) path.push(parentEdge[v]);
            return path.reverse();
        }
        closed[id] = 1;
        const cost = costs[id];
        for (let i = offsets[id]; i < offsets[id + 1]; i++) {
            const edge = outgoing[i], base = edge * 7, mask = edges[base + 6];
            const v = edges[base + 1];
            if (closed[v]) continue;
            const road = mask & groundMask;
            if (!road && !(waterSpeed && (mask & 8))) continue;
            const seconds = road ? edges[base + timeOffset] / 10 * roadScale : edges[base + 2] / waterSpeed;
            const next = cost + (usage ? seconds * penalties[usage[edge]] : seconds);
            if (next >= costs[v]) continue;
            costs[v] = next;
            parentNode[v] = id;
            parentEdge[v] = edge;
            const dx = points[v].x - target.x, dy = points[v].y - target.y;
            frontier.push(v, next + Math.sqrt(dx * dx + dy * dy) / maxSpeed);
        }
    }
    return null;
}

function searchRoute({ graph, profiles, hulls, vehicleClass, startUe, endUe, pace = "typical", fromMain = false, allowStraightFallback = false }, usage) {
    const { profile, amphibious } = vehicleClass;
    const speeds = profiles[profile];
    if (!speeds) return { ok: false, reason: "unsupported" };
    const distance = euclidDistUe(startUe, endUe);
    const timedPath = [];
    const edgeIndices = [];
    let t = 0, distanceM = 0;
    function add(point, seconds, segment, meters) {
        const { x, y } = point;
        if (timedPath.length) distanceM += meters ?? euclidDistUe(timedPath.at(-1), point);
        t += seconds;
        timedPath.push({ x, y, t, segment });
    }
    function result(isEstimate = false) {
        return { ok: true, timedPath, edgeIndices, distanceM, travelSec: t, arrivalSec: t, isEstimate };
    }
    if (profile === "heli") {
        add(startUe, 0, "air");
        if (fromMain) add(startUe, speeds.takeoffSec, "air");
        add(endUe, distance / speeds.cruiseSpeed, "air");
        add(endUe, speeds.landingSec, "air");
        return result();
    }
    const groundMask = profile === "boat" ? 0 : profile === "wheeled_fast" ? 7 : 6;
    const paceScale = groundMask ? (speeds.paceScale?.[pace] ?? 1) : 1;
    const accessSpeed = (speeds.offroadSpeed ?? speeds.waterSpeed) / paceScale;
    function unavailable(reason) {
        if (!allowStraightFallback) return { ok: false, reason };
        add(startUe, 0, "estimate");
        add(endUe, distance / accessSpeed, "estimate");
        return result(true);
    }
    if (!graph?.points.length) return unavailable("no_map_data");
    const waterSpeed = profile === "boat" ? speeds.waterSpeed : amphibious ? SWIM_SPEED : 0;
    const mask = groundMask | (waterSpeed ? 8 : 0);
    const start = findNearestNode(graph, startUe, mask, "outMask"), end = findNearestNode(graph, endUe, mask, "inMask");
    if (start < 0 || end < 0) return unavailable("unsnappable");

    const hullSpeed = groundMask && vehicleClass.hull && hulls?.[vehicleClass.hull] ? hulls[vehicleClass.hull] : speeds.roadSpeed;
    const roadScale = groundMask ? profiles.wheeled_med.roadSpeed / hullSpeed * paceScale : 1;
    // Quantized replay edges can exceed the profile's nominal cap.
    const bound = Math.max(speeds.maxSpeed, groundMask ? graph.maxBaselineSpeed / roadScale : 0, waterSpeed * graph.maxWaterDistanceRatio);
    const steps = findPath(graph, start, end, groundMask, waterSpeed, roadScale, pace, bound, usage);
    if (!steps) return unavailable("disconnected");
    add(startUe, 0, "access");
    const entry = graph.points[start];
    add(entry, euclidDistUe(entry, startUe) / accessSpeed, "access");
    for (const edge of steps) {
        const base = edge * 7, edges = graph.edges;
        const road = edges[base + 6] & groundMask;
        const meters = edges[base + 2];
        const seconds = road ? edges[base + (pace === "fast" ? 3 : 4)] / 10 * roadScale : meters / waterSpeed;
        edgeIndices.push(edge);
        add(graph.points[edges[base + 1]], seconds, road ? "road" : "water", meters);
    }
    add(endUe, euclidDistUe(graph.points[end], endUe) / accessSpeed, "access");
    return result();
}

export function computeRoute(options) {
    return searchRoute(options);
}

function interiorOverlap(a, b) {
    let shared = 0;
    for (const edge of a) if (b.has(edge)) shared++;
    const union = a.size + b.size - shared;
    return union ? shared / union : 1;
}

export function computeTopRoutes(options, maxRoutes = 3) {
    const primary = computeRoute(options);
    if (!primary.ok) return primary;

    const routes = [primary], interiors = [];
    if (!primary.edgeIndices.length || maxRoutes <= 1) return { ok: true, routes };
    const margin = Math.max(2, Math.round(100 / options.graph.cellSize));
    if (primary.edgeIndices.length <= 2 * margin) return { ok: true, routes };
    const usage = workspace(options.graph).usage;
    usage.fill(0);
    let interior = new Set(primary.edgeIndices.slice(margin, -margin));
    while (interior.size && routes.length < Math.min(3, maxRoutes)) {
        interiors.push(interior);
        for (const edge of interior) usage[edge]++;
        const candidate = searchRoute(options, usage);
        if (!candidate.ok || candidate.travelSec > primary.travelSec * 1.65) break;
        interior = new Set(candidate.edgeIndices.slice(margin, -margin));
        if (interiors.some(previous => interiorOverlap(previous, interior) >= 0.72)) break;
        routes.push(candidate);
    }
    routes.sort((a, b) => a.travelSec - b.travelSec);
    return { ok: true, routes };
}

function routeBearing(path, x, y, next) {
    let aheadX = x, aheadY = y, remaining = 35;
    for (let i = next; i < path.length && remaining > 0; i++) {
        const dx = path[i].x - aheadX, dy = path[i].y - aheadY;
        const length = Math.hypot(dx, dy);
        if (!length) continue;
        const fraction = Math.min(1, remaining / length);
        aheadX += dx * fraction;
        aheadY += dy * fraction;
        remaining -= length;
    }
    let dx = aheadX - x, dy = aheadY - y;
    for (let i = next - 1; !dx && !dy && i >= 0; i--) {
        dx = x - path[i].x;
        dy = y - path[i].y;
    }
    return dx || dy ? (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360 : 0;
}

export function interpolatePositionAt(path, timeSec) {
    const first = path[0], last = path[path.length - 1];
    if (timeSec < first.t) return { x: first.x, y: first.y, bearingDeg: routeBearing(path, first.x, first.y, 1), status: "waiting" };
    if (timeSec >= last.t) return { x: last.x, y: last.y, bearingDeg: routeBearing(path, last.x, last.y, path.length), status: "arrived" };
    let lo = 0, hi = path.length - 1;
    while (hi - lo > 1) {
        const mid = (hi + lo) >> 1;
        if (path[mid].t <= timeSec) lo = mid;
        else hi = mid;
    }
    const a = path[lo], b = path[hi];
    const f = (timeSec - a.t) / (b.t - a.t);
    const dx = b.x - a.x, dy = b.y - a.y;
    const x = a.x + dx * f, y = a.y + dy * f;
    return { x, y, bearingDeg: routeBearing(path, x, y, hi), status: "moving" };
}
