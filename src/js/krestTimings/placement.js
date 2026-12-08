export function trackMapClicks(map) {
    const container = map.getContainer();
    let down = null, up = null;
    function reset() { down = up = null; }
    function track(event) {
        if (down && event.pointerId === down.pointerId &&
            Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >= 6) reset();
    }
    container.addEventListener("pointerdown", event => {
        reset();
        if (event.isPrimary && event.button === 0) down = event;
    }, true);
    container.addEventListener("pointermove", track, true);
    container.addEventListener("pointerup", event => {
        track(event);
        if (down && event.pointerId === down.pointerId) up = event;
    }, true);
    container.addEventListener("pointercancel", reset, true);
    container.addEventListener("pointerleave", () => {
        if (!up) reset();
    });
    map.on("movestart move zoomstart dragend", reset);

    return (click, ignored) => {
        const valid = up && (!ignored || [down, up, click].every(event => !event.target.closest(ignored)));
        reset();
        return Boolean(valid);
    };
}

export function capturePlacement(map, { pick, hover, cancel, isStationaryClick }) {
    const container = map.getContainer();
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    const ignoredSelector = ".krest-timings-ui, .leaflet-control";
    const ignored = event => event.target.closest?.(ignoredSelector);
    container.classList.add("krest-timings-placing");
    if (map.drawingMode) map.disableDrawingMode();
    map.mouseLocationPopup.close();

    container.addEventListener("pointermove", event => {
        if (!ignored(event) && event.pointerType === "mouse") hover(event);
    }, options);
    container.addEventListener("pointerleave", () => hover(null), options);
    function consume(event) {
        event.stopImmediatePropagation();
        event.preventDefault();
    }
    for (const type of ["click", "dblclick", "contextmenu"]) {
        container.addEventListener(type, event => {
            if (ignored(event)) return;
            consume(event);
            if (type !== "click" || !isStationaryClick(event, ignoredSelector) || event.detail > 1) return;
            const point = map.pointerEventToLatLng(event);
            if (map.imageBounds.contains(point)) pick(point);
        }, options);
    }
    window.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            consume(event);
            cancel();
        }
    }, options);
    return (finished = false) => {
        listeners.abort();
        container.classList.remove("krest-timings-placing");
        if (!finished) return;
        // The second click and dblclick can arrive after the finish pin closed placement.
        const tail = new AbortController();
        const guard = event => {
            if (!ignored(event) && (event.detail > 1 || event.type === "dblclick")) consume(event);
        };
        for (const type of ["click", "dblclick"]) container.addEventListener(type, guard, { capture: true, signal: tail.signal });
        setTimeout(() => tail.abort(), 800);
    };
}
