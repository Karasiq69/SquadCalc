import assert from "node:assert/strict";
import test from "node:test";
import { MAPS } from "../../src/data/maps.js";
import { euclidDistUe, formatDelta, formatTime, latLngToUe, ueToLatLng } from "../../src/js/krestTimings/coords.js";
import { classifyVehicle } from "../../src/js/krestTimings/vehicleClassifier.js";
import { buildGraph, createDataClient, defaultProfiles as profiles } from "../../src/js/krestTimings/dataClient.js";
import { trackMapClicks } from "../../src/js/krestTimings/placement.js";
import { computeRoute, computeTopRoutes, findNearestNode, interpolatePositionAt, matchRolloutRecord } from "../../src/js/krestTimings/router.js";

const point = (x, y = 0) => ({ x, y });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, actual + " != " + expected);
const graph = (nodes, edges) => buildGraph({ schemaVersion: 1, cellSize: 50, nodes, edges: edges.flat() });
const vehicle = (profile, amphibious = false, hull = null) => ({ profile, amphibious, hull });
const route = (graph, options = {}) => computeRoute({
    graph, profiles, startUe: point(0), endUe: point(100), vehicleClass: vehicle("wheeled_med"), ...options
});

for (const name of ["BlackCoast", "Skorpo", "AlBasrah"]) {
    test(name + " uses independent UE metre scales and preserves absolute origin", () => {
        const bounds = MAPS.find(map => map.name === name).SDK_data.minimap;
        const [x0, y0] = bounds.corner0, [x1, y1] = bounds.corner1;
        const ue = point(x0 + 0.25 * (x1 - x0), y0 + 0.75 * (y1 - y0));
        const loc = ueToLatLng(ue, bounds, 256);
        near(loc.lat, -192);
        near(loc.lng, 64);
        near(euclidDistUe(ue, latLngToUe(loc, bounds, 256)), 0);
    });
}

test("vehicle bearing follows the four cardinal directions through arrival", () => {
    for (const [x, y, degrees] of [[0, -100, 0], [100, 0, 90], [0, 100, 180], [-100, 0, 270]]) {
        const path = [{ x: 0, y: 0, t: 0 }, { x, y, t: 10 }, { x, y, t: 12 }];
        for (const time of [-1, 5, 11, 12]) near(interpolatePositionAt(path, time).bearingDeg, degrees);
    }
});

test("vehicle starts turning before reaching a bend", () => {
    const path = [{ x: 0, y: 0, t: 0 }, { x: 20, y: 0, t: 4 }, { x: 20, y: -30, t: 10 }];
    near(interpolatePositionAt(path, 0.5).bearingDeg, 45);
});

test("formats driving times and signed comparison deltas", () => {
    assert.equal(formatTime(119.8), "02:00");
    assert.equal(formatDelta(31), "+31с");
    assert.equal(formatDelta(-12), "-12с");
});

test("classifies the blueprint before the roster name or role", () => {
    for (const [rawType, expected] of [
        ["BP_MTLB_LOGI_IMF_C", vehicle("tracked", true, "mtlb")], ["BP_Ural_375_Logi_MIL_C", vehicle("wheeled_med", false, "ural")],
        ["BP_M113A3_Logistics_C", vehicle("tracked", false, "m113")], ["BP_M1151_TOW_C", vehicle("wheeled_fast", false, "m1151")],
        ["BP_CH146_Raven_C", vehicle("heli")], ["BP_Z8G_C", vehicle("heli")], ["BP_RHIB_Logistics_C", vehicle("boat")],
        ["BP_RHIB_QJZ89_C", vehicle("boat")], ["BP_CPV_Transport_C", vehicle("wheeled_fast", false, "cpv")],
        ["BP_CTM131_QJZ89_C", vehicle("wheeled_med", false, "ctm")], ["BP_Quadbike_C", vehicle("wheeled_fast", false, "quad")],
        ["BP_EmplacedBGM71TOW_Tripod_C", vehicle("unsupported")]
    ]) assert.deepEqual(classifyVehicle({ rawType, type: "Logistics", vehType: "Transport" }), expected);
    assert.deepEqual(classifyVehicle({ rawType: "BP_MTLB_C", isAmphibious: false }), vehicle("tracked", false, "mtlb"));
    assert.deepEqual(classifyVehicle({ type: "Unknown", spawnerSize: "Helicopter" }), vehicle("heli"));
    assert.deepEqual(classifyVehicle({ vehType: "Scout" }), vehicle("wheeled_fast"));
    assert.deepEqual(classifyVehicle({}), vehicle("unsupported"));
});

test("nearby riverbanks stay disconnected until a straight-line estimate is requested", () => {
    const river = graph([0, 0, 50, 0, 50, 50, 100, 50], [[0, 1, 50, 30, 50, 2, 2], [2, 3, 50, 30, 50, 2, 2]]);
    const endUe = point(100, 50);
    assert.deepEqual(route(river, { endUe }), { ok: false, reason: "disconnected" });
    const fallback = route(river, { endUe, allowStraightFallback: true, departureSec: 5 });
    assert.ok(fallback.isEstimate);
    assert.ok(fallback.timedPath.every(p => p.segment === "estimate"));
    near(fallback.arrivalSec, Math.hypot(100, 50) / profiles.wheeled_med.offroadSpeed);
});

test("trucks take observed roads around bike-only shortcuts, respecting direction and pace", () => {
    const map = graph([0, 0, 50, 50, 100, 0], [
        [0, 2, 100, 20, 40, 5, 1], [0, 1, 71, 70, 90, 5, 2], [1, 2, 71, 70, 90, 5, 2]
    ]);
    assert.equal(route(map).travelSec, 18);
    assert.equal(route(map, { pace: "fast" }).travelSec, 14);
    near(route(map, { vehicleClass: vehicle("wheeled_fast") }).travelSec, 4 * 16.5 / 22);
    near(route(map, { vehicleClass: vehicle("wheeled_med", false, "kamaz"), hulls: { kamaz: 24, ural: 20 } }).travelSec, 18 * 16.5 / 24);
    assert.equal(route(map, { startUe: point(100), endUe: point(0) }).reason, "disconnected");
});

test("vehicles start at zero even with legacy delay fields and move at observed speed", () => {
    const map = graph([0, 0, 50, 0, 100, 0], [[0, 1, 50, 40, 100, 2, 2], [1, 2, 50, 10, 20, 2, 2]]);
    const truck = route(map, { delay: 6, departureSec: 360 });
    assert.equal(truck.timedPath[0].t, 0);
    assert.equal(truck.arrivalSec, truck.travelSec);
    assert.equal(truck.travelSec, 12);
    assert.deepEqual(interpolatePositionAt(truck.timedPath, 5), { ...point(25), bearingDeg: 90, status: "moving" });
    near(interpolatePositionAt(truck.timedPath, 11).x, 75);
    assert.equal(interpolatePositionAt(truck.timedPath, 12).status, "arrived");
});

test("snapping requires compatible nodes within 250 m and accounts for access legs", () => {
    const map = graph([0, 0, 100, 0], [[0, 1, 100, 50, 60, 1, 2]]);
    assert.equal(route(map, { startUe: point(-251) }).reason, "unsnappable");
    const accessed = route(map, { startUe: point(-250), endUe: point(130) });
    near(accessed.travelSec, 6 + 280 / profiles.wheeled_med.offroadSpeed);
    assert.deepEqual(accessed.timedPath.map(p => p.segment), ["access", "access", "road", "access"]);
    assert.equal(route(null).reason, "no_map_data");
    assert.ok(route(null, { allowStraightFallback: true }).isEstimate);
});

test("water edges use boat or amphibious swim speeds", () => {
    const map = graph([0, 0, 100, 0], [[0, 1, 100, 40, 50, 1, 8]]);
    assert.equal(route(map).reason, "unsnappable");
    const boat = route(map, { vehicleClass: vehicle("boat") });
    near(boat.travelSec, 100 / profiles.boat.waterSpeed);
    assert.ok(boat.timedPath.some(p => p.segment === "water"));
    near(route(map, { vehicleClass: vehicle("tracked", true) }).travelSec, 100 / 4.5);
});

test("air routes hold at takeoff and landing, including a custom mid-air start", () => {
    const options = { vehicleClass: vehicle("heli"), endUe: point(480), departureSec: 60 };
    const main = route(null, { ...options, fromMain: true });
    assert.equal(main.travelSec, 34);
    near(interpolatePositionAt(main.timedPath, 10).x, 0);
    near(interpolatePositionAt(main.timedPath, 17).x, 240);
    near(interpolatePositionAt(main.timedPath, 30).x, 480);
    assert.equal(route(null, options).travelSec, 22);
});

test("rapid map switches discard stale responses, share parsed graphs and retry failures", async () => {
    const requests = new Map();
    const client = createDataClient(file => new Promise(resolve => requests.set(file.split("/").at(-1), resolve)));
    const manifest = { schemaVersion: 1, baselineProfile: "wheeled_med", profiles,
        maps: Object.fromEntries(["A", "B"].map(key => [key, { file: "maps/" + key + ".v1.json", matches: 4 }])) };
    const json = value => ({ ok: true, json: async () => value });
    const raw = { schemaVersion: 1, cellSize: 50, nodes: [], edges: [] };
    const pending = client.load("A");
    requests.get("manifest.json")(json(manifest));
    await new Promise(resolve => setImmediate(resolve));
    const current = client.load("B");
    await new Promise(resolve => setImmediate(resolve));
    requests.get("B.v1.json")({ ok: false });
    assert.equal((await current).failed, true);
    requests.get("A.v1.json")(json({ ...raw, map: "A" }));
    assert.equal(await pending, null);
    const retry = client.load("B");
    await new Promise(resolve => setImmediate(resolve));
    requests.get("B.v1.json")(json({ ...raw, map: "B" }));
    const ready = await retry;
    assert.equal(ready.matches, 4);
    assert.equal(ready.graph, (await client.load("B")).graph);
});

test("manifest uses no-cache and map graph requests append generatedAt version", async () => {
    const calls = [];
    const manifest = {
        schemaVersion: 1,
        generatedAt: "2026-12-12T18:53:56.243Z",
        baselineProfile: "wheeled_med",
        profiles,
        maps: { OskilRiver: { file: "maps/OskilRiver.v1.json", matches: 33 } }
    };
    const raw = { schemaVersion: 1, map: "OskilRiver", cellSize: 20, nodes: [], edges: [] };
    const client = createDataClient(async (url, init) => {
        calls.push({ url, init });
        return { ok: true, json: async () => (url.endsWith("manifest.json") ? manifest : raw) };
    });
    const res = await client.load("OskilRiver");
    assert.equal(res.failed, false);
    assert.equal(res.matches, 33);
    assert.deepEqual(calls[0], { url: "/krest-timings/manifest.json", init: { cache: "no-cache" } });
    assert.deepEqual(calls[1], {
        url: "/krest-timings/maps/OskilRiver.v1.json?v=2026-12-12T18%3A53%3A56.243Z",
        init: undefined
    });
});

function corridors(branchTimes, sharedInterior = 0) {
    const nodes = [0, 0], edges = [];
    function next(x, y = 0) {
        nodes.push(x, y);
        return nodes.length / 2 - 1;
    }
    function connect(u, v, seconds) {
        edges.push([u, v, 10, seconds * 10, seconds * 10, 1, 2]);
    }
    let fork = 0;
    for (let i = 0; i < 2 + sharedInterior; i++) {
        const v = next(i + 1);
        connect(fork, v, 1);
        fork = v;
    }
    const join = next(90);
    for (const [branch, times] of branchTimes.entries()) {
        let u = fork;
        for (const [i, seconds] of times.entries()) {
            const v = i === times.length - 1 ? join : next(50 + i, 10 * branch);
            connect(u, v, seconds);
            u = v;
        }
    }
    const last = next(95);
    connect(join, last, 1);
    connect(last, next(100), 1);
    return { graph: graph(nodes, edges), profiles, startUe: point(0), endUe: point(100), vehicleClass: vehicle("wheeled_med"), departureSec: 360 };
}

test("three corridors share Main exits and destination approaches but keep distinct interiors and true times", () => {
    const options = corridors([[5, 5], [6, 6], [7, 7]]);
    const { routes } = computeTopRoutes(options);
    assert.deepEqual(routes.map(r => r.travelSec), [14, 16, 18]);
    assert.deepEqual(routes[0], computeRoute(options));
    const used = new Set();
    for (const r of routes) {
        assert.equal(r.distanceM, 60);
        assert.equal(r.arrivalSec, r.travelSec);
        assert.equal(r.timedPath.at(-1).t, r.arrivalSec);
        for (const edge of r.edgeIndices.slice(2, -2)) {
            assert.ok(!used.has(edge));
            used.add(edge);
        }
    }
    assert.equal(computeTopRoutes(options, 2).routes.length, 2);
});

test("alternative acceptance excludes 72% interior Jaccard overlap and excessive true travel time", () => {
    assert.equal(computeTopRoutes(corridors([[2, 2, 2], [2, 2, 2, 2]], 18)).routes.length, 1);
    assert.equal(computeTopRoutes(corridors([[2, 2, 2], [2, 2, 2, 2]], 17)).routes.length, 2);
    assert.equal(computeTopRoutes(corridors([[5, 5], [10, 10]])).routes.length, 1);
});

test("heli and explicit straight-line estimates each provide one timed, measured path", () => {
    const options = { ...corridors([]), graph: null };
    assert.deepEqual(computeTopRoutes(options), { ok: false, reason: "no_map_data" });
    for (const mode of [{ vehicleClass: vehicle("heli") }, { allowStraightFallback: true }]) {
        const { routes } = computeTopRoutes({ ...options, ...mode });
        assert.equal(routes.length, 1);
        assert.equal(routes[0].distanceM, 100);
        assert.deepEqual(routes[0].edgeIndices, []);
        assert.equal(routes[0].arrivalSec, routes[0].timedPath.at(-1).t);
    }
});

test("snap rings compare across cell boundaries and break equal distances by node ID", () => {
    const map = buildGraph({ schemaVersion: 1, cellSize: 100, nodes: [-1, 0, 1, 0, 30, 0, 0, 0],
        edges: [0, 1, 2, 1, 1, 1, 2, 1, 2, 29, 1, 1, 1, 2, 3, 3, 1, 1, 1, 1, 8] });
    assert.equal(map.cellSize, 100);
    assert.equal(findNearestNode(map, point(0), 2), 0);
    assert.equal(findNearestNode(map, point(0), 8), 3);
    assert.equal(findNearestNode(map, point(-251), 2), 0);
    assert.equal(findNearestNode(map, point(-251, 1), 2), -1);
    assert.equal(findNearestNode(map, point(-0.01), 6), 0);
});

test("legacy graphs default to 50 m cells", () => {
    assert.equal(buildGraph({ schemaVersion: 1, nodes: [], edges: [] }).cellSize, 50);
});

test("20 m graphs snap across 13 rings and keep three routes with shared approaches", () => {
    const nodes = [], edges = [];
    function node(x, y = 0) {
        nodes.push(x, y);
        return nodes.length / 2 - 1;
    }
    function edge(u, v, seconds = 2) {
        const dist = Math.hypot(nodes[2 * v] - nodes[2 * u], nodes[2 * v + 1] - nodes[2 * u + 1]);
        edges.push(u, v, dist, seconds * 10, seconds * 10, 1, 2);
    }

    let fork = node(0);
    for (let x = 20; x <= 280; x += 20) {
        const v = node(x);
        edge(fork, v);
        fork = v;
    }
    const join = node(320);
    for (const [i, y] of [0, 20, -20].entries()) {
        const branch = node(300, y);
        edge(fork, branch, 2 + i);
        edge(branch, join, 2 + i);
    }
    let end = join;
    for (let x = 340; x <= 420; x += 20) {
        const v = node(x);
        edge(end, v);
        end = v;
    }

    const map = buildGraph({ schemaVersion: 1, cellSize: 20, nodes, edges });
    const startUe = point(-250);
    assert.equal(map.cellSize, 20);
    assert.equal(findNearestNode(map, startUe, 2), 0);
    assert.equal(findNearestNode(map, point(-251), 2), -1);
    const { routes } = computeTopRoutes({ graph: map, profiles, startUe, endUe: point(420), vehicleClass: vehicle("wheeled_med") });
    assert.deepEqual(routes.map(r => r.timedPath.find(p => p.x === 300).y), [0, 20, -20]);
});

test("only stationary background clicks survive pointer and Leaflet gesture filtering", () => {
    const container = new EventTarget();
    const mapEvents = new EventTarget();
    container.closest = () => null;
    const stationary = trackMapClicks({
        getContainer: () => container,
        on(types, listener) { for (const type of types.split(" ")) mapEvents.addEventListener(type, listener); }
    });
    function pointer(type, x = 0, overrides = {}) {
        const event = Object.assign(new Event(type), { pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: 0 }, overrides);
        container.dispatchEvent(event);
        return event;
    }
    const click = () => stationary(pointer("click"), ".leaflet-interactive");
    assert.equal(click(), false);
    for (const type of ["movestart", "zoomstart", "move", "dragend"]) {
        pointer("pointerdown");
        pointer("pointerup", 2);
        mapEvents.dispatchEvent(new Event(type));
        assert.equal(click(), false);
    }
    pointer("pointerdown");
    pointer("pointermove", 6);
    pointer("pointerup", 1);
    assert.equal(click(), false);
    pointer("pointerdown");
    pointer("pointerup", 6);
    assert.equal(click(), false);
    pointer("pointerdown");
    pointer("pointerdown", 0, { pointerId: 2, isPrimary: false });
    pointer("pointerup");
    assert.equal(click(), false);
    pointer("pointerdown");
    pointer("pointercancel");
    pointer("pointerup");
    assert.equal(click(), false);
    pointer("pointerdown");
    pointer("pointerup", 5);
    pointer("pointerleave");
    assert.equal(click(), true);
    assert.equal(click(), false);
    pointer("pointerdown");
    pointer("pointerup");
    container.closest = () => container;
    assert.equal(click(), false);
});

test("reused A* buffers keep previous routes intact across searches and failures", () => {
    const options = corridors([[5, 5], [6, 6], [7, 7]]);
    const first = computeTopRoutes(options);
    const snapshot = structuredClone(first);
    assert.equal(computeTopRoutes({ ...options, startUe: options.endUe, endUe: options.startUe }).reason, "disconnected");
    assert.deepEqual(computeRoute(options), snapshot.routes[0]);
    assert.deepEqual(computeTopRoutes(options), snapshot);
    assert.deepEqual(first, snapshot);
});

test("matches rollout record only when fromMain, main, 100m flag radius, and vehicle profile align", () => {
    const built = buildGraph({
        schemaVersion: 1, cellSize: 50, nodes: [0, 0, 100, 0], edges: [0, 1, 100, 60, 80, 3, 2],
        records: [
            { mainX: 0, mainY: 0, flagX: 800, flagY: 0, flag: "Niva Upper", profile: "wheeled_med", timeSec: 98, driver: "Arti_Marti", clan: "[DSHB]", path: [0, 0, 800, 0] },
            { mainX: 0, mainY: 0, flagX: 900, flagY: 0, flag: "Niva Lower", profile: "wheeled_med", timeSec: 112, driver: "Other", clan: null, path: [0, 0, 900, 0] },
            { mainX: 0, mainY: 0, flagX: 800, flagY: 0, flag: "Niva Upper", profile: "wheeled_fast", timeSec: 74, driver: "FastGuy", clan: null, path: [0, 0, 800, 0] }
        ]
    });
    const hit = matchRolloutRecord(built.records, { fromMain: true, startUe: point(50), endUe: point(820), vehicleClass: vehicle("wheeled_med") });
    assert.equal(hit?.driver, "Arti_Marti");
    assert.equal(hit?.timeSec, 98);
    assert.equal(matchRolloutRecord(built.records, { fromMain: false, startUe: point(50), endUe: point(820), vehicleClass: vehicle("wheeled_med") }), null);
    assert.equal(matchRolloutRecord(built.records, { fromMain: true, startUe: point(50), endUe: point(820), vehicleClass: vehicle("tracked") }), null);
    assert.equal(matchRolloutRecord(built.records, { fromMain: true, startUe: point(500), endUe: point(820), vehicleClass: vehicle("wheeled_med") }), null);
    assert.equal(matchRolloutRecord(built.records, { fromMain: true, startUe: point(50), endUe: point(1050), vehicleClass: vehicle("wheeled_med") }), null);
    assert.equal(matchRolloutRecord(built.records, { fromMain: true, startUe: point(50), endUe: point(820), vehicleClass: vehicle("wheeled_med") }, { travelSec: 60, isEstimate: false }), null);
    assert.equal(matchRolloutRecord(built.records, { fromMain: true, startUe: point(50), endUe: point(820), vehicleClass: vehicle("wheeled_med") }, { travelSec: 85, isEstimate: false })?.driver, "Arti_Marti");
    const multi = [
        { mainX: 0, mainY: 0, flagX: 800, flagY: 0, flag: "A", profile: "wheeled_fast", hull: "pmv", timeSec: 120, driver: "SlowClose", clan: null },
        { mainX: 0, mainY: 0, flagX: 840, flagY: 0, flag: "A", profile: "wheeled_fast", hull: "kozak", timeSec: 95, driver: "FastFar", clan: null }
    ];
    assert.equal(matchRolloutRecord(multi, { fromMain: true, startUe: point(0), endUe: point(800), vehicleClass: vehicle("wheeled_fast") })?.driver, "FastFar");
    assert.equal(matchRolloutRecord(multi, { fromMain: true, startUe: point(0), endUe: point(800), vehicleClass: vehicle("wheeled_fast", false, "pmv") })?.driver, "SlowClose");
});
