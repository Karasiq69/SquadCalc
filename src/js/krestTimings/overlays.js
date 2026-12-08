import { Bounds, DivIcon, LayerGroup, Marker, Polyline } from "leaflet";
import { formatTime, ueToLatLng } from "./coords.js";
import { interpolatePositionAt } from "./router.js";
import { driveTime, teamBadge, vehicleIcon } from "./ui.js";

const markerPane = "krestTimingsMarkersPane";
const routePane = "krestTimingsRoutesPane";

function divergencePoint(path, primary) {
    let best = path[0], maxDistance = -1;
    for (const point of path) {
        let nearest = Infinity;
        for (let i = 1; i < primary.length; i++) {
            const a = primary[i - 1], b = primary[i];
            const dx = b.x - a.x, dy = b.y - a.y;
            const length = dx * dx + dy * dy;
            const t = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
            nearest = Math.min(nearest, (point.x - a.x - t * dx) ** 2 + (point.y - a.y - t * dy) ** 2);
            if (nearest <= maxDistance) break;
        }
        if (nearest > maxDistance) {
            best = point;
            maxDistance = nearest;
        }
    }
    return best;
}

function content(kind, team, ...children) {
    const el = document.createElement("span");
    el.className = "krest-timings-" + kind;
    el.dataset.team = team;
    el.append(...children);
    return el;
}

function marker(group, point, html, zIndexOffset = 0, size = 0) {
    const icon = new DivIcon({ html, className: "krest-timings-marker", iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
    return new Marker(point, { icon, pane: markerPane, interactive: false, keyboard: false, zIndexOffset }).addTo(group);
}

export function createOverlays(map, actions) {
    const container = map.createPane(markerPane);
    const routeContainer = map.createPane(routePane);
    routeContainer.classList.add("krest-timings-routes");
    for (const element of [container, routeContainer]) {
        element.classList.add("krest-timings-pane");
        for (const type of ["click", "dblclick", "contextmenu", "pointerdown"]) {
            element.addEventListener(type, e => e.stopPropagation());
        }
    }
    const clusters = new LayerGroup().addTo(map);
    const routes = new LayerGroup().addTo(map);
    const placement = new LayerGroup().addTo(map);
    const preview = new LayerGroup().addTo(map);
    const alternatives = new LayerGroup().addTo(map);
    const ghost = new LayerGroup().addTo(map);
    const drawings = new Map();
    let layouts = [], selected = null, cancelDrag = null, placing = null;
    const project = ue => ueToLatLng(ue, map.activeMap.SDK_data.minimap, map.pixelSize);

    function path(group, color, primary, click) {
        const line = new Polyline([], {
            pane: routePane, color, weight: primary ? 4 : 3, opacity: primary ? 0.8 : 0.72,
            dashArray: primary ? null : "7 6", interactive: Boolean(click), bubblingPointerEvents: false
        });
        if (click) line.on("add", () => {
            line.getElement().onclick = event => { event.stopPropagation(); click(); };
        });
        return line.addTo(group);
    }

    function activate(handle, label, action) {
        handle.classList.add("is-interactive");
        handle.setAttribute("role", "button");
        handle.setAttribute("aria-label", label);
        handle.tabIndex = 0;
        handle.onclick = event => { event.stopPropagation(); action(); };
        handle.onkeydown = event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                action();
            }
        };
    }

    function drawAlternatives(group, plan, variants, active, color, pinned, slots = []) {
        const primary = variants[active]?.timedPath;
        const occupied = primary ? [primary[0], primary.at(-1)].map(point => {
            const center = map.latLngToContainerPoint(project(point));
            return new Bounds(center.subtract([24, 15]), center.add([24, 33]));
        }) : [];
        let count = 0;
        for (const [index, result] of variants.entries()) {
            if (index === active) continue;
            const point = project(divergencePoint(result.timedPath, primary));
            let slot = slots[count];
            if (!slot) {
                const promote = pinned ? () => actions.promote(plan, index) : null;
                const label = driveTime(result, index);
                const badge = content("variant", plan.team, label);
                if (promote) activate(badge, "Выбрать маршрут " + label.textContent, promote);
                slot = { line: path(group, color, false, promote), badge, label, marker: marker(group, point, badge, 200) };
                slots[count] = slot;
            }
            count++;
            slot.line.setLatLngs(result.timedPath.map(project));
            slot.marker.setLatLng(point);
            slot.badge.hidden = false;
            slot.label.lastChild.textContent = formatTime(result.travelSec);
            const anchor = map.latLngToContainerPoint(point);
            let offset = 0;
            let bounds = new Bounds(anchor.subtract([32, 21]), anchor.add([32, -4]));
            while (occupied.some(box => box.intersects(bounds))) {
                offset -= 19;
                bounds = new Bounds(bounds.min.subtract([0, 19]), bounds.max.subtract([0, 19]));
            }
            occupied.push(bounds);
            slot.badge.style.marginTop = offset + "px";
        }
        for (let i = count; i < slots.length; i++) {
            slots[i].line.setLatLngs([]);
            slots[i].badge.hidden = true;
        }
    }

    function drawGhost(plan) {
        ghost.clearLayers();
        const record = plan?.record;
        if (!record?.path?.length) return;
        const points = [];
        for (let i = 0; i < record.path.length; i += 2) {
            points.push({ x: record.path[i], y: record.path[i + 1] });
        }
        if (points.length < 2) return;
        new Polyline(points.map(project), {
            pane: routePane, color: "#fbbf24", weight: 2.5, opacity: 0.55,
            dashArray: "5 5", interactive: false, bubblingPointerEvents: false
        }).addTo(ghost);
        const primary = plan.result?.timedPath;
        const anchor = primary?.length ? divergencePoint(points, primary) : points[Math.floor(points.length * 0.6)];
        const holder = record.clan ? record.clan + " " + record.driver : record.driver;
        const badge = document.createElement("span");
        badge.className = "krest-timings-ghost";
        badge.textContent = formatTime(record.timeSec) + " " + holder;
        marker(ghost, project(anchor), badge, 180);
    }

    function select(plan) {
        selected = plan;
        alternatives.clearLayers();
        for (const [route, { finish }] of drawings) finish.setAttribute("aria-pressed", String(route === selected));
        if (selected) drawAlternatives(alternatives, selected, selected.variants, selected.active, selected.color, true);
        drawGhost(selected);
    }

    function highlight(plan) {
        for (const [route, { line }] of drawings) {
            const focused = route === plan;
            line.setStyle({ weight: focused ? 5 : 4, opacity: focused ? 0.95 : plan ? 0.35 : 0.8 });
            if (focused) line.bringToFront();
        }
        drawGhost(plan || selected);
    }

    function draggable(layer, plan, field, handle) {
        handle.classList.add("is-draggable");
        handle.addEventListener("pointerdown", down => {
            if (!down.isPrimary || down.button !== 0 || cancelDrag) return;
            down.preventDefault();
            down.stopPropagation();
            const pointer = down.pointerId, start = layer.getLatLng();
            const margin = handle.style.marginTop;
            const center = map.latLngToContainerPoint(start).add([0, parseFloat(margin) || 0]);
            const offset = center.subtract(map.pointerEventToContainerPoint(down));
            const listeners = new AbortController();
            const options = { signal: listeners.signal };
            const previousPan = map.dragging.enabled();
            const drawing = drawings.get(plan);
            const color = actions.routeColor(plan);
            const variantSlots = [];
            let dragging = false, frame = null, live = null, previewLine = null;
            if (previousPan) map.dragging.disable();
            handle.setPointerCapture(pointer);
            function redraw() {
                frame = null;
                const result = actions.preview(plan, field, layer.getLatLng());
                const variants = result?.routes || [];
                previewLine.setLatLngs(variants.length ? variants[0].timedPath.map(project) : []);
                drawAlternatives(preview, plan, variants, 0, color, false, variantSlots);
                live.firstChild.textContent = variants.length ? formatTime(variants[0].travelSec) : "Маршрут не найден";
            }
            function position(event) {
                return map.containerPointToLatLng(map.pointerEventToContainerPoint(event).add(offset));
            }
            function move(event) {
                if (event.pointerId !== pointer) return;
                if (!dragging) {
                    if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 4) return;
                    dragging = true;
                    actions.begin();
                    previewLine = path(preview, color, true);
                    alternatives.clearLayers();
                    ghost.clearLayers();
                    if (drawing) {
                        drawing.line.getElement().style.visibility = "hidden";
                        drawing.layer.getElement().hidden = true;
                        drawing.finish.classList.add("is-editing");
                    }
                    live = driveTime(null);
                    live.classList.add("is-live");
                    handle.append(live);
                    handle.style.marginTop = "0px";
                    layer.setZIndexOffset(5000);
                    handle.classList.add("is-dragging");
                }
                layer.setLatLng(position(event));
                if (frame === null) frame = requestAnimationFrame(redraw);
            }
            function finish(suppressClick = false) {
                listeners.abort();
                cancelDrag = null;
                if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
                if (previousPan) map.dragging.enable();
                if (frame !== null) cancelAnimationFrame(frame);
                preview.clearLayers();
                if (dragging) {
                    layer.setLatLng(start);
                    handle.style.marginTop = margin;
                    handle.classList.remove("is-dragging");
                    live.remove();
                    layer.setZIndexOffset(field === "source" ? 600 : 450);
                    if (drawing) {
                        drawing.finish.classList.remove("is-editing");
                        drawing.line.getElement().style.visibility = "";
                        drawing.layer.getElement().hidden = false;
                    }
                    select(selected);
                }
                if (dragging && suppressClick === true) {
                    // A drag can replace the handle before the browser dispatches its click.
                    const guard = new AbortController();
                    const capture = { capture: true, signal: guard.signal };
                    const mapElement = map.getContainer();
                    for (const type of ["click", "dblclick"]) {
                        window.addEventListener(type, click => {
                            if (click.detail && mapElement.contains(click.target)) click.stopImmediatePropagation();
                        }, capture);
                    }
                    window.addEventListener("pointerdown", () => guard.abort(), capture);
                    setTimeout(() => guard.abort(), 800);
                }
            }
            cancelDrag = finish;
            handle.addEventListener("pointermove", move, options);
            handle.addEventListener("pointerup", event => {
                if (event.pointerId !== pointer) return;
                const point = position(event);
                finish(true);
                if (dragging) {
                    actions.drop(plan, field, point);
                }
            }, options);
            handle.addEventListener("lostpointercapture", finish, options);
            handle.addEventListener("pointercancel", finish, options);
            window.addEventListener("blur", finish, options);
            window.addEventListener("keydown", event => {
                if (event.key === "Escape") finish();
            }, options);
        });
    }

    function positionSlots() {
        const positions = layouts.map(({ main, slots }) => {
            const base = map.latLngToContainerPoint(main);
            const direction = main.lng < map.pixelSize / 2 ? 1 : -1;
            const bounds = new Bounds();
            for (const { x, y, halfWidth } of slots) {
                const center = base.add([direction * x, y]);
                bounds.extend(center.subtract([halfWidth, 20]));
                bounds.extend(center.add([halfWidth, 20]));
            }
            return { base, direction, bounds, slots };
        });
        const [a, b] = positions;
        if (b && a.bounds.intersects(b.bounds)) {
            a.direction = a.base.x <= b.base.x ? -1 : 1;
            b.direction = -a.direction;
        }
        for (const { base, direction, slots } of positions) {
            for (const { layer, x, y } of slots) {
                layer.setLatLng(map.containerPointToLatLng(base.add([direction * x, y])));
            }
        }
    }
    map.on("zoomstart", () => cancelDrag?.());
    map.on("zoomend", () => {
        positionSlots();
        if (selected) select(selected);
    });

    function showClusters(teams) {
        cancelDrag?.();
        clusters.clearLayers();
        layouts = [];
        for (const side of teams) {
            const { main, team } = side;
            const vehicles = side.vehicles.filter(plan => plan.vehicleClass.profile !== "unsupported");
            if (!main || !vehicles.length) continue;
            const slots = [];
            layouts.push({ main, slots });
            function slot(x, y, html, halfWidth) {
                const layer = marker(clusters, main, html, 600);
                slots.push({ x, y, layer, halfWidth });
                return layer;
            }
            const columns = Math.min(4, vehicles.length);
            const top = -(Math.ceil(vehicles.length / columns) - 1) * 17;
            slot(38 + (columns - 1) * 17, top - 27, content("cluster", team, teamBadge(side, true)), 38);
            for (const [i, plan] of vehicles.entries()) {
                const token = content("token", team, vehicleIcon(plan));
                token.title = "Команда " + team + " " + side.faction + " " + plan.name + " ×" + plan.count + " (" + plan.mobility + ")";
                const layer = slot(38 + (i % columns) * 34, top + Math.floor(i / columns) * 34, token, 15);
                draggable(layer, plan, "source", token);
            }
        }
        positionSlots();
    }

    function drawPlan(plan, handles) {
        const { team, result } = plan;
        const removeRoute = event => {
            event.preventDefault();
            event.stopPropagation();
            actions.remove(plan);
        };
        const line = path(routes, plan.color, true, () => actions.select(plan));
        line.getElement().oncontextmenu = removeRoute;
        line.setLatLngs(result.timedPath.map(project));
        const start = content("start-handle", team, content("start", team, "А"));
        start.style.setProperty("--route", plan.color);
        start.title = "Перетащите старт маршрута " + plan.name + " (ПКМ — удалить)";
        start.addEventListener("contextmenu", removeRoute);
        const finish = content("finish", team, vehicleIcon(plan), driveTime(result, plan.variants.length > 1 ? plan.active : undefined));
        finish.style.setProperty("--route", plan.color);
        finish.title = plan.name + ". ЛКМ — выбор, перетаскивание — финиш, ПКМ — удалить";
        finish.addEventListener("contextmenu", removeRoute);
        activate(finish, plan.name + " " + formatTime(result.travelSec), () => actions.select(plan));
        finish.onpointerenter = () => highlight(plan);
        finish.onpointerleave = () => highlight(null);
        for (const [field, handle] of [["startUe", start], ["endUe", finish]]) {
            const point = plan[field];
            const key = point.x + "," + point.y;
            const count = handles.get(key) || 0;
            handle.style.marginTop = count * 48 + "px";
            handles.set(key, count + 1);
            draggable(marker(routes, project(point), handle, 450, handle === start ? 30 : 0), plan, field, handle);
        }
        const image = vehicleIcon(plan);
        const mover = content("mover", team, image);
        mover.style.setProperty("--route", plan.color);
        const layer = marker(routes, project(plan.startUe), mover, 500);
        drawings.set(plan, { layer, image, line, finish, result, arrived: false, animation: null });
    }

    function clearPlacementPreview() {
        if (!placing) return;
        if (placing.frame !== null) cancelAnimationFrame(placing.frame);
        placing = null;
        preview.clearLayers();
    }

    function placePreview(plan, point) {
        if (!plan || !point) {
            clearPlacementPreview();
            return;
        }
        if (!placing || placing.plan !== plan) {
            clearPlacementPreview();
            const color = actions.routeColor(plan);
            const line = path(preview, color, true);
            const live = driveTime(null);
            live.classList.add("is-live");
            const token = content("token", plan.team, vehicleIcon(plan), live);
            token.style.setProperty("--route", color);
            const pin = marker(preview, point, token, 5000);
            placing = { plan, color, line, pin, live, slots: [], frame: null, point };
        }
        placing.point = point;
        placing.pin.setLatLng(point);
        if (placing.frame === null) {
            placing.frame = requestAnimationFrame(() => {
                if (!placing) return;
                const current = placing;
                current.frame = null;
                const result = actions.preview(current.plan, "endUe", current.point);
                const variants = result?.routes || [];
                current.line.setLatLngs(variants.length ? variants[0].timedPath.map(project) : []);
                drawAlternatives(preview, current.plan, variants, 0, current.color, false, current.slots);
                current.live.firstChild.textContent = variants.length ? formatTime(variants[0].travelSec) : "Маршрут не найден";
            });
        }
    }

    return {
        clusters: showClusters, select, highlight, placePreview,
        cancelDrag() { cancelDrag?.(); },
        show(plans) {
            for (const drawing of drawings.values()) drawing.animation?.cancel();
            routes.clearLayers();
            drawings.clear();
            select(null);
            const handles = new Map();
            for (const plan of plans) drawPlan(plan, handles);
        },
        place(main, start, team) {
            clearPlacementPreview();
            placement.clearLayers();
            if (main) marker(placement, main, content("ring", team));
            if (start) marker(placement, project(start), content("start", team, "А"));
        },
        playback(playing, time, speed) {
            const active = playing || time > 0;
            container.classList.toggle("is-playback", active);
            for (const [plan, drawing] of drawings) {
                const path = drawing.line.getElement();
                path.classList.toggle("krest-timings-flow", active);
                drawing.animation?.cancel();
                const remaining = (plan.result.travelSec - time) / speed;
                if (playing && remaining > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
                    drawing.animation = path.animate([
                        { strokeDashoffset: "16", opacity: 0.8 }, { opacity: 0.5 }, { strokeDashoffset: "0", opacity: 0.8 }
                    ], { duration: 1000, iterations: remaining });
                }
            }
        },
        at(time) {
            for (const drawing of drawings.values()) {
                const arrived = time >= drawing.result.travelSec;
                if (arrived && drawing.arrived) continue;
                drawing.arrived = arrived;
                const position = interpolatePositionAt(drawing.result.timedPath, time);
                drawing.layer.setLatLng(project(position));
                drawing.image.style.transform = `rotate(${position.bearingDeg}deg)`;
            }
        }
    };
}
