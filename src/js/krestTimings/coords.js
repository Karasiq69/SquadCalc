export function ueToLatLng({ x, y }, { corner0, corner1 }, pixelSize) {
    const sx = pixelSize / Math.abs(corner1[0] - corner0[0]);
    const sy = pixelSize / Math.abs(corner1[1] - corner0[1]);
    return { lat: -(y - corner0[1]) * sy, lng: (x - corner0[0]) * sx };
}

export function latLngToUe({ lat, lng }, { corner0, corner1 }, pixelSize) {
    const sx = pixelSize / Math.abs(corner1[0] - corner0[0]);
    const sy = pixelSize / Math.abs(corner1[1] - corner0[1]);
    return { x: corner0[0] + lng / sx, y: corner0[1] - lat / sy };
}

export function euclidDistUe(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
}

export function formatTime(seconds) {
    const rounded = Math.max(0, Math.round(seconds));
    return [Math.floor(rounded / 60), rounded % 60].map(n => String(n).padStart(2, "0")).join(":");
}

export function formatDelta(seconds) {
    const rounded = Math.round(seconds);
    return (rounded < 0 ? "-" : "+") + Math.abs(rounded) + "с";
}
