import i18next from "i18next";
import { vehicleUrl } from "./assets.js";
import { classifyVehicle } from "./vehicleClassifier.js";
import { formatDelta, formatTime } from "./coords.js";

const labels = { wheeled_fast: "Лёгкая колёсная техника", wheeled_med: "Колёсная техника", tracked: "Гусеничная техника", heli: "Вертолёт", boat: "Катер", unsupported: "Тип техники не поддерживается" };
const matchPlurals = new Intl.PluralRules("ru");
const matchForms = { one: "матч", few: "матча", many: "матчей", other: "матча" };

function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = "krest-timings-" + className;
    return el;
}

function button(label, action) {
    const el = element("button", label);
    el.type = "button";
    el.addEventListener("click", action);
    return el;
}

export function vehiclePlan(vehicle, side) {
    const vehicleClass = classifyVehicle(vehicle);
    const mobility = labels[vehicleClass.profile] + (vehicleClass.amphibious ? ", амфибия" : "");
    return {
        ...side, mobility, vehicleClass, name: i18next.t(vehicle.type, { ns: "vehicles" }),
        icon: vehicleUrl(vehicle.icon), count: vehicle.count ?? 1
    };
}

export function vehicleIcon(plan) {
    const img = element("img", undefined, "vehicle-icon");
    img.src = plan.icon;
    img.addEventListener("error", () => { img.src = "/img/icons/default/vehicles/map_truck_transport.svg"; }, { once: true });
    img.alt = "";
    img.draggable = false;
    return img;
}

export function teamBadge({ team, faction, flag }, compact = false) {
    const badge = element("span", undefined, "faction");
    const img = element("img");
    img.src = flag;
    img.alt = "";
    img.draggable = false;
    img.addEventListener("error", () => { img.src = "/img/flags/unknown.webp"; }, { once: true });
    badge.append(img, compact ? faction : "Команда " + team + " " + faction);
    return badge;
}

export function driveTime(result, variant) {
    const label = element("span", result ? formatTime(result.travelSec) : "Маршрут не найден", "time");
    if (variant !== undefined) label.prepend("#" + (variant + 1) + " ");
    return label;
}

export function createUI(actions) {
    const toggle = button("Кресты.Навигатор", actions.toggle);
    toggle.lang = "ru";
    toggle.className = "krest-timings-toggle krest-timings-ui";
    toggle.setAttribute("aria-controls", "krest-timings-panel");
    document.querySelector("#krestServers").after(toggle);
    const root = element("div", undefined, "ui");
    root.lang = "ru";
    root.innerHTML = `
        <div class="krest-timings-dock">
            <section id="krest-timings-panel" class="krest-timings-panel" aria-label="Кресты.Навигатор">
                <div class="krest-timings-settings">
                    <span data-id="coverage" title="Карта и число матчей"><span data-id="mapName">Кресты.Навигатор</span> <small data-id="matchCount"></small></span>
                    <div data-id="pace" role="group" aria-label="Темп движения"></div>
                    <button type="button" data-id="drawer" aria-controls="krest-timings-roster">Список</button>
                    <button type="button" data-id="clear" hidden>Сброс</button>
                    <button type="button" data-id="close" aria-label="Закрыть навигатор">×</button>
                </div>
                <div class="krest-timings-notice" data-id="message" role="status" hidden></div>
                <p class="krest-timings-hint" data-id="hint" hidden>Перетащите технику с мейна или откройте «Список»</p>
                <div id="krest-timings-roster" class="krest-timings-rosters" data-id="drawerBody">
                    <div class="krest-timings-tabs" data-id="tabs" role="group" aria-label="Выбрать команду"></div>
                    <div data-id="rosters"></div>
                </div>
            </section>
            <section class="krest-timings-comparison" data-id="comparison" aria-label="Сравнение маршрутов" hidden>
                <div data-id="results"></div>
                <div class="krest-timings-player"><button type="button" data-id="play">Старт</button>
                    <button type="button" data-id="stop">Стоп</button>
                    <div data-id="speed" role="group" aria-label="Скорость воспроизведения"></div>
                    <div class="krest-timings-seek"><span data-id="progress" aria-hidden="true"></span><input data-id="scrubber" type="range" min="0" step="any" value="0" aria-label="Время воспроизведения"></div><output data-id="timestamp" aria-live="off"></output>
                </div>
            </section>
        </div>
        <div class="krest-timings-banner" data-id="banner" hidden><span data-id="instruction" role="status"></span><button type="button" data-id="cancel">Отмена</button></div>
        <div class="krest-timings-tooltip" data-id="tooltip" aria-hidden="true" hidden></div>`;
    document.body.append(root);
    const parts = Object.fromEntries(Array.from(root.querySelectorAll("[data-id]"), el => [el.dataset.id, el]));
    const routeButtons = new Map();
    const panel = root.querySelector("section");
    for (const key of ["close", "cancel", "clear", "play", "stop"]) parts[key].onclick = () => actions[key]();
    parts.scrubber.onpointerdown = actions.pause;
    parts.scrubber.onkeydown = event => {
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) actions.pause();
    };
    parts.scrubber.oninput = event => actions.seek(Number(event.target.value));
    const clock = document.createTextNode("");
    parts.timestamp.append(clock);
    let progress = null, lastSecond = -1, durationLabel = "";
    function tick(time) {
        const second = Math.round(time);
        if (second === lastSecond) return;
        lastSecond = second;
        clock.textContent = formatTime(second) + " / " + durationLabel;
    }

    function choices(group, entries, initial, select) {
        const parent = parts[group];
        for (const [key, label] of entries) {
            const item = button(label, () => {
                for (const sibling of parent.children) sibling.setAttribute("aria-pressed", String(sibling === item));
                select(key);
            });
            item.setAttribute("aria-pressed", String(key === initial));
            parent.append(item);
        }
    }
    choices("speed", [[8, "8×"], [16, "16×"]], 8, actions.speed);
    choices("pace", [["typical", "Обычный"], ["fast", "Быстрый"]], "typical", actions.pace);
    choices("tabs", [[1, "Команда 1"], [2, "Команда 2"]], 1, team => { panel.dataset.team = team; });
    panel.dataset.team = 1;
    let ready = false, hasRoutes = false;
    function updateHint() {
        parts.hint.hidden = !ready || hasRoutes || !parts.drawerBody.hidden || !parts.message.hidden;
    }
    function drawer(open) {
        parts.drawerBody.hidden = !open;
        parts.drawer.setAttribute("aria-expanded", String(open));
        updateHint();
    }
    parts.drawer.onclick = () => drawer(parts.drawerBody.hidden);
    function show(open) {
        if (!open) drawer(false);
        root.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
    }
    show(false);
    const tooltip = parts.tooltip;
    return {
        show,
        suspend(active) { toggle.disabled = active; },
        ready(enabled) {
            ready = enabled;
            parts.pace.hidden = !enabled;
            parts.drawer.hidden = !enabled;
            if (!enabled) drawer(false);
            updateHint();
        },
        coverage(label, matches) {
            parts.mapName.textContent = label || "Кресты.Навигатор";
            parts.matchCount.textContent = typeof matches === "number" ? matches + " " + matchForms[matchPlurals.select(matches)] : matches ?? "";
        },
        message(text, action) {
            const message = parts.message;
            message.replaceChildren();
            if (!text) {
                message.hidden = true;
                delete message.dataset.tone;
                updateHint();
                return;
            }
            const opts = typeof text === "string" ? { title: text } : text;
            message.dataset.tone = opts.tone || "info";
            const body = element("div", undefined, "notice-body");
            body.append(element("strong", opts.title));
            if (opts.detail) body.append(element("span", opts.detail));
            message.append(body);
            if (action) {
                const label = typeof action === "function" ? "По прямой" : action.label;
                const onClick = typeof action === "function" ? action : action.onClick;
                message.append(button(label, onClick));
            }
            message.hidden = false;
            updateHint();
        },
        rosters(teams, enabled) {
            parts.rosters.replaceChildren();
            parts.tabs.hidden = !teams.length;
            for (const side of teams) {
                const section = element("section", undefined, "team");
                const { team, main, vehicles } = side;
                section.dataset.team = team;
                const heading = element("h3");
                heading.append(teamBadge(side));
                section.append(heading);
                const tab = parts.tabs.children[team - 1];
                tab.dataset.team = team;
                tab.replaceChildren(teamBadge(side));
                for (const plan of vehicles) {
                    const { name, vehicleClass } = plan;
                    const row = element("div", undefined, "vehicle");
                    const vehicleName = element("strong", name);
                    vehicleName.title = name;
                    const count = element("span", "×" + plan.count, "count");
                    const controls = element("div", undefined, "actions");
                    const choose = fromMain => { drawer(false); actions.choose(plan, fromMain); };
                    const mainButton = button("От мейна", () => choose(true));
                    const customButton = button("А→Б", () => choose(false));
                    customButton.disabled = !enabled || vehicleClass.profile === "unsupported";
                    mainButton.disabled = customButton.disabled || !main;
                    controls.append(mainButton, customButton);
                    row.append(vehicleIcon(plan), vehicleName, count, controls);
                    section.append(row);
                }
                if (!vehicles.length) section.append(element("p", "В подразделении нет техники"));
                parts.rosters.append(section);
            }
        },
        placement(text) {
            root.classList.toggle("krest-timings-picking", Boolean(text));
            parts.banner.hidden = !text;
            parts.instruction.textContent = tooltip.textContent = text;
            tooltip.hidden = true;
        },
        hover(event) {
            tooltip.hidden = !event;
            if (!event) return;
            tooltip.style.left = Math.max(0, Math.min(window.innerWidth - tooltip.offsetWidth, event.clientX + 22)) + "px";
            tooltip.style.top = Math.max(0, Math.min(window.innerHeight - tooltip.offsetHeight, event.clientY - 14)) + "px";
        },
        results(routes) {
            hasRoutes = routes.length > 0;
            parts.comparison.hidden = parts.clear.hidden = !hasRoutes;
            updateHint();
            routeButtons.clear();
            parts.results.replaceChildren();
            const fastest = Math.min(...routes.map(r => r.result.travelSec));
            for (const route of routes) {
                const { name, result } = route;
                const row = element("div", undefined, "result");
                row.style.setProperty("--route", route.color);
                row.onpointerenter = () => actions.highlight(route);
                row.onpointerleave = () => actions.highlight(null);
                const select = button("", () => actions.select(route));
                select.className = "krest-timings-route";
                select.title = "Команда " + route.team + " " + route.faction + " " + name + (result.isEstimate ? " (оценка по прямой)" : "");
                const identity = element("strong", name);
                if (result.isEstimate) identity.append(element("small", "Оценка по прямой"));
                if (route.record) {
                    const holder = route.record.clan ? route.record.clan + " " + route.record.driver : route.record.driver;
                    const hullNote = route.record.hull && route.record.hull !== route.vehicleClass?.hull ? " (" + route.record.hull + ")" : "";
                    const recordEl = element("small", "Рекорд " + formatTime(route.record.timeSec) + " " + holder + hullNote, "record");
                    recordEl.title = "Рекорд до " + route.record.flag + " " + formatTime(route.record.timeSec) + " " + holder + hullNote;
                    identity.append(recordEl);
                }
                const delta = Math.round(result.travelSec) - Math.round(fastest);
                const difference = element("span", delta ? formatDelta(delta) : "Первый", "difference");
                const badge = element("span", undefined, "route-icon");
                badge.append(vehicleIcon(route));
                select.append(badge, identity, driveTime(result, route.variants.length > 1 ? route.active : undefined), difference);
                const remove = button("×", () => actions.remove(route));
                remove.setAttribute("aria-label", "Удалить маршрут " + name);
                row.append(select, remove);
                routeButtons.set(route, select);
                parts.results.append(row);
            }
        },
        select(route) {
            for (const [plan, button] of routeButtons) button.setAttribute("aria-pressed", String(plan === route));
        },
        tick,
        playback(time, end, playing, speed) {
            parts.scrubber.max = end;
            parts.scrubber.value = time;
            parts.stop.disabled = !playing && !time;
            parts.play.firstChild.textContent = playing ? "Пауза" : "Старт";
            durationLabel = formatTime(end);
            lastSecond = -1;
            tick(time);
            progress?.cancel();
            parts.scrubber.parentElement.classList.toggle("is-playing", playing);
            if (playing) {
                progress = parts.progress.animate([
                    { transform: "scaleX(" + time / end + ")" }, { transform: "scaleX(1)" }
                ], { duration: (end - time) * 1000 / speed, fill: "forwards" });
            }
        }
    };
}
