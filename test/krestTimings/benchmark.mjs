import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { buildGraph } from "../../src/js/krestTimings/dataClient.js";
import { computeTopRoutes } from "../../src/js/krestTimings/router.js";

const file = process.argv[2];
if (!file) throw new Error("Pass the path to maps/Yehorivka.v1.json");
const json = path => JSON.parse(readFileSync(path, "utf8"));
const raw = json(file);
const graph = buildGraph(raw);
const { profiles } = json(resolve(dirname(file), "../manifest.json"));
const nodes = graph.points.filter(node => node.mask & 6);
let seed = 425;
function pick() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return nodes[Math.floor(seed / 0x100000000 * nodes.length)];
}
const pairs = Array.from({ length: 20 }, () => ({
    graph, profiles, vehicleClass: { profile: "wheeled_med" }, startUe: pick(), endUe: pick()
}));
for (const pair of pairs) computeTopRoutes(pair);
const times = [];
const arrivals = [];
for (const pair of pairs) {
    const start = performance.now();
    const result = computeTopRoutes(pair);
    times.push(performance.now() - start);
    arrivals.push(result.routes?.map(route => route.travelSec) ?? result.reason);
}
times.sort((a, b) => a - b);
console.log(JSON.stringify({
    nodes: graph.points.length, edges: raw.edges.length / 7, pairs: times.length,
    median: (times[9] + times[10]) / 2, p95: times[18], max: times[19], arrivals
}));
