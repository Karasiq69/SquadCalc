const vehicleRoot = "/img/icons/default/vehicles/";
const flagRoot = "/img/flags/";

// Weak contexts index the filenames already served by CopyWebpackPlugin.
const vehicleFiles = import.meta.webpackContext("../../../public/img/icons/default/vehicles", { recursive: false, regExp: /\.svg$/i, mode: "weak" });
const flagFiles = import.meta.webpackContext("../../../public/img/flags", { recursive: true, regExp: /^\.\/[^/]+\/[^/]+\.webp$/i, mode: "weak" });

function filenames(context) {
    return new Map(context.keys().map(key => [key.slice(2).toLowerCase(), key.slice(2)]));
}

const vehicles = filenames(vehicleFiles);
const flags = filenames(flagFiles);

export function vehicleUrl(icon) {
    const name = (icon || "").trim().split("/").pop().replace(/\.svg$/i, "").toLowerCase();
    return vehicleRoot + encodeURIComponent(vehicles.get(name + ".svg") ?? "map_truck_transport.svg");
}

export function flagUrl(folder, faction) {
    const name = flags.get(((folder || "vanilla") + "/" + faction.trim() + ".webp").toLowerCase());
    return flagRoot + (name ? name.split("/").map(encodeURIComponent).join("/") : "unknown.webp");
}
