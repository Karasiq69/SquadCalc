import "../../components/krestTimings/timings.scss";
import { flagUrl } from "./assets.js";
import { latLngToUe } from "./coords.js";
import { createDataClient } from "./dataClient.js";
import { createOverlays } from "./overlays.js";
import { capturePlacement, trackMapClicks } from "./placement.js";
import { computeTopRoutes, matchRolloutRecord } from "./router.js";
import { createUI, vehiclePlan } from "./ui.js";

const palettes = [
    ["#38bdf8", "#22d3ee", "#60a5fa", "#818cf8", "#2dd4bf"],
    ["#f97316", "#fbbf24", "#fb7185", "#f59e0b", "#fdba74"]
];

function selectedTeams(app) {
    const { layer } = app.minimap;
    const factions = layer?.factions;
    if (!app.LAYER_SELECTOR.value || !factions?.factionData?.units) return [];
    const teams = [];
    for (const team of [1, 2]) {
        const faction = factions["FACTION" + team + "_SELECTOR"].value;
        if (!faction) return [];
        const selected = factions["UNIT" + team + "_SELECTOR"].value;
        const unit = factions.factionData.units["team" + team + "Units"]?.find(u => u.unitObjectName === selected);
        if (!unit) return [];
        const point = layer.mains.find(m => m.objectName.toLowerCase().includes("team" + team))?.latlng;
        const main = Array.isArray(point) ? { lat: point[0], lng: point[1] } : point;
        const vehicles = (unit.vehicles || []).filter(v => v.spawnerSize !== "Boat" || factions.factionData["team" + team + "boats"] !== false);
        const flag = flagUrl(layer.modFolder, faction);
        const label = factions["FACTION" + team + "_SELECTOR"].selectedOptions[0]?.textContent?.trim() || "";
        const side = { team, main, faction: label || faction, flag };
        teams.push({ ...side, vehicles: vehicles.map(vehicle => vehiclePlan(vehicle, side)) });
    }
    return teams;
}

export function initKrestTimings(app) {
    const map = app.minimap;
    const isStationaryClick = trackMapClicks(map);
    const client = createDataClient();
    const ue = point => latLngToUe(point, map.activeMap.SDK_data.minimap, map.pixelSize);
    const overlays = createOverlays(map, {
        begin() { cancel(); pause(); pending = null; ui.message(""); },
        preview(plan, field, point) {
            if (!open || !data || !map.imageBounds.contains(point)) return null;
            const next = dragPlan(plan, field, point);
            return solve(next);
        },
        drop(plan, field, point) {
            if (!open || !data || !map.imageBounds.contains(point)) return;
            if (field === "source" && pixelsApart(plan.main, point) <= 25) return;
            add(dragPlan(plan, field, point), field === "source" ? null : plan);
        },
        promote, select, routeColor, remove
    });
    let open = false, data = null, routes = [], selected = null;
    let pace = "typical", pending = null;
    let stopPlacement = null, refreshTimer;
    let time = 0, end = 0, speed = 8, frame = null, previousMs = 0;

    const ui = createUI({
        toggle() { if (open) close(); else if (!app.is3DOpen) { open = true; ui.show(true); refresh(); } },
        close, cancel, clear, choose, select, pause, highlight: overlays.highlight,
        pace(value) { pace = value; recalculate(); },
        speed(value) {
            if (frame !== null) advanceTime(performance.now());
            speed = value;
            displayTime();
        },
        stop() { cancelFrame(); time = 0; displayTime(); },
        play() {
            if (frame !== null) { pause(); return; }
            if (!end || app.is3DOpen) return;
            if (time >= end) time = 0;
            previousMs = performance.now();
            frame = requestAnimationFrame(advance);
            displayTime();
        },
        seek(value) { cancelFrame(); time = value; displayTime(); },
        remove
    });

    function remove(route) {
        if (selected === route) selected = null;
        routes = routes.filter(item => item !== route);
        pending = null;
        ui.message("");
        renderRoutes();
    }

    function displayTime() {
        const playing = frame !== null;
        ui.playback(time, end, playing, speed);
        overlays.playback(playing, time, speed);
        if (open && data && (playing || time > 0)) overlays.at(time);
    }

    function cancelFrame() {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
    }

    function pause() {
        if (frame === null) return;
        cancelFrame();
        displayTime();
    }

    function advanceTime(now) {
        time = Math.min(end, time + (now - previousMs) / 1000 * speed);
        previousMs = now;
    }

    function advance(now) {
        if (app.is3DOpen || !open) { pause(); return; }
        advanceTime(now);
        if (time >= end) {
            frame = null;
            time = 0;
            displayTime();
            return;
        }
        overlays.at(time);
        ui.tick(time);
        frame = requestAnimationFrame(advance);
    }

    function renderRoutes() {
        overlays.cancelDrag();
        cancelFrame();
        end = Math.max(0, ...routes.map(r => r.result.travelSec));
        time = Math.min(time, end);
        ui.results(routes);
        overlays.show(open ? routes : []);
        updateSelection();
        displayTime();
    }

    function solve(plan) {
        return computeTopRoutes({ ...plan, graph: data.graph, profiles: data.profiles, hulls: data.hulls, pace });
    }

    function routeColor(plan) {
        if (plan.color) return plan.color;
        const palette = palettes[plan.team - 1];
        const uses = palette.map(color => routes.filter(route => route.color === color).length);
        return palette[uses.indexOf(Math.min(...uses))];
    }

    function updateSelection() {
        ui.select(selected);
        overlays.select(selected);
    }

    function select(plan) {
        selected = selected === plan ? null : plan;
        updateSelection();
    }

    function deselect() {
        if (selected) select(null);
    }

    function pixelsApart(a, b) {
        return map.latLngToContainerPoint(a).distanceTo(map.latLngToContainerPoint(b));
    }

    function dragPlan(plan, field, point) {
        if (field === "source") return { ...plan, fromMain: true, startUe: ue(plan.main), endUe: ue(point) };
        if (field === "endUe") return { ...plan, endUe: ue(point), allowStraightFallback: false };
        const fromMain = Boolean(plan.main && pixelsApart(plan.main, point) <= 20);
        return { ...plan, fromMain, startUe: ue(fromMain ? plan.main : point), allowStraightFallback: false };
    }

    function promote(plan, index) {
        plan.active = index;
        renderRoutes();
    }

    function recalculate() {
        if (!data) return;
        for (const plan of routes) {
            const result = solve(plan);
            if (result.ok) {
                plan.variants = result.routes;
                plan.active = Math.min(plan.active, plan.variants.length - 1);
                plan.record = matchRolloutRecord(data.graph?.records, plan, result.routes[0]);
            }
        }
        time = 0;
        renderRoutes();
    }

    function add(plan, existing = null) {
        if (!data || !open || app.is3DOpen) return;
        const result = solve(plan);
        if (!result.ok) {
            pending = plan;
            ui.message({
                title: "Маршрут по дорогам не найден",
                detail: "В реплеях нет пути между этими точками. Можно оценить время по прямой.",
                tone: "warn"
            }, {
                label: "По прямой",
                onClick() {
                    if (pending === plan && (!existing || routes.includes(existing))) {
                        add({ ...plan, allowStraightFallback: true }, existing);
                    }
                }
            });
            return;
        }
        pending = null;
        ui.message("");
        const pinned = {
            ...plan, color: routeColor(plan), variants: result.routes, active: 0,
            record: matchRolloutRecord(data.graph?.records, plan, result.routes[0]),
            get result() { return this.variants[this.active]; }
        };
        if (existing) {
            routes[routes.indexOf(existing)] = pinned;
            if (selected === existing) selected = pinned;
        } else routes.push(pinned);
        renderRoutes();
    }

    function cancel(finished = false) {
        stopPlacement?.(finished);
        stopPlacement = null;
        overlays.place(null, null);
        ui.placement("");
    }

    function choose(plan, fromMain) {
        if (!open || app.is3DOpen || !data) return;
        cancel();
        pause();
        pending = null;
        ui.message("");
        overlays.cancelDrag();
        let startUe = fromMain ? ue(plan.main) : null;
        let previewPlan = startUe ? { ...plan, fromMain, startUe } : null;
        function prompt() {
            ui.placement(startUe ? "Выберите финиш" : "Выберите старт");
            overlays.place(plan.main, startUe, plan.team);
        }
        prompt();
        stopPlacement = capturePlacement(map, {
            cancel, isStationaryClick,
            hover(event) {
                ui.hover(event);
                if (!event || !previewPlan) {
                    overlays.placePreview(null, null);
                    return;
                }
                const point = map.pointerEventToLatLng(event);
                overlays.placePreview(map.imageBounds.contains(point) ? previewPlan : null, point);
            },
            pick(point) {
                if (app.is3DOpen) { cancel(); return; }
                if (!startUe) {
                    fromMain = Boolean(plan.main && map.latLngToContainerPoint(point).distanceTo(map.latLngToContainerPoint(plan.main)) <= 20);
                    startUe = ue(fromMain ? plan.main : point);
                    previewPlan = { ...plan, fromMain, startUe };
                    prompt();
                } else {
                    cancel(true);
                    add({ ...plan, fromMain, startUe, endUe: ue(point) });
                }
            }
        });
    }

    function clear() {
        cancel();
        pending = null;
        selected = null;
        routes = [];
        time = 0;
        ui.message("");
        renderRoutes();
    }

    function close() {
        open = false;
        cancel();
        pause();
        pending = null;
        client.invalidate();
        overlays.cancelDrag();
        overlays.clusters([]);
        overlays.show([]);
        ui.show(false);
        if (!app.is3DOpen) document.querySelector(".krest-timings-toggle").focus();
    }

    async function refresh() {
        if (!open) return;
        const teams = selectedTeams(app);
        ui.message("");
        if (!teams.length || !map.activeMap.SDK_data?.minimap) {
            clear();
            ui.ready(false);
            ui.coverage(map.activeMap?.name || "Кресты.Навигатор");
            overlays.clusters([]);
            ui.rosters([], false);
            if (!app.LAYER_SELECTOR.value) {
                ui.message({
                    title: "Выберите слой карты",
                    detail: "Укажите карту и слой в панели справа, чтобы появились мейны и техника.",
                    tone: "info"
                });
            } else if (!teams.length) {
                ui.message({
                    title: "Выберите фракции",
                    detail: "Укажите фракции и подразделения обеих команд в панели справа.",
                    tone: "info"
                });
            } else {
                ui.message({
                    title: "Координаты карты недоступны",
                    detail: "Для этой карты пока нет данных масштаба для расчёта маршрутов.",
                    tone: "warn"
                });
            }
            return;
        }
        if (!data || data.failed) {
            ui.ready(false);
            ui.coverage(map.activeMap.name, "Загрузка…");
            ui.rosters(teams, false);
            const loaded = await client.load(map.activeMap.name);
            if (!loaded) return;
            data = loaded;
            if (data.failed) {
                ui.coverage(map.activeMap.name, "Ошибка");
                ui.message({
                    title: "Не удалось загрузить реплеи",
                    detail: "Проверьте соединение и попробуйте ещё раз.",
                    tone: "error"
                }, { label: "Повторить", onClick: refresh });
                return;
            }
        }
        ui.ready(true);
        ui.coverage(map.activeMap.name, data.graph ? data.matches : "Нет реплеев");
        if (!data.graph) {
            ui.message({
                title: "Нет реплеев по этой карте",
                detail: "Дорожный граф ещё не собран — маршруты по дорогам недоступны, только оценка по прямой.",
                tone: "warn"
            });
        }
        overlays.clusters(teams);
        ui.rosters(teams, true);
        recalculate();
    }

    function changed() {
        client.invalidate();
        data = null;
        overlays.cancelDrag();
        overlays.clusters([]);
        clearTimeout(refreshTimer);
        if (!open && !routes.length) return;
        clear();
        if (open) refreshTimer = setTimeout(refresh, 0);
    }
    document.querySelectorAll(".dropbtn, .dropbtn5, .dropbtn8, .dropbtn9, .dropbtn10, .dropbtn11").forEach(el => {
        el.addEventListener("change", changed);
    });
    document.addEventListener("layer:loaded", changed);
    map.getContainer().addEventListener("click", event => {
        if (!open || stopPlacement) return;
        if (event.target.closest(".krest-timings-pane")) {
            if (event.detail && !isStationaryClick(event)) event.stopImmediatePropagation();
            return;
        }
        if (!selected || !isStationaryClick(event, ".krest-timings-ui, .krest-timings-pane, .leaflet-control, .leaflet-interactive, .leaflet-popup")) return;
        event.stopImmediatePropagation();
        deselect();
    }, true);
    window.addEventListener("keydown", event => {
        if (open && event.key === "Escape") deselect();
    }, true);
    function suspend() {
        if (app.is3DOpen && open) close();
        ui.suspend(app.is3DOpen);
    }
    new MutationObserver(suspend).observe(app.threeDView, { attributes: true, attributeFilter: ["hidden"] });
    suspend();
}
