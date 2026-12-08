const staticObject = /emplace|tripod|deployable|baseplate|bunker|static|ammocrate|soundspline|^bpzis3|^bp(?:tow|hmg|mortar)|^saviewctrl/;
const chassis = [
    ["heli", /heli|mi8|mi17|mi24|uh60|uh1|ah\d|ch146|z8|z9a|sa330|loach|raven|nh90|mrh90/],
    ["boat", /rhib|boat|cpv|pbx/],
    ["wheeled_fast", /luwv|luvw|tapv|tigr|matv|hmmwv|humvee|lppv|csk|cobra|technical|simir|brdm|quad|bike|motorcycle|jeep|pmv|bushmaster|caiman|cougar|minsk|m1151|m1097|lmtv|gwagon|kozak|safir|lynxatv/],
    ["tracked", /mtlb|btrd|btrzd|btrmdm|m113|fv432|aav|bmp|bmd|bradley|warrior|zbd|zsd|sprut|t72|t62|t64|t90|m1a|abrams|leopard|challenger|ztz|m60|fv510|bvp|fv107|fv4034|acv15|bfv|m7a3|m1064|ztd05|^bp2a6/],
    ["wheeled_med", /ural|kamaz|m939|^(?:bp)?man|msvs|ctm|btr80|btr82|btr4|stryker|lav|coyote|zbl|zsl|pars|m1126|m1128|vab|boxer|truck|logi|kraz|bm21|wz551|m1117|(?:us|caf|wpmc)util/],
];
const amphibiousHull = /btr80|btr82|btr4|btrd|bmp|bmd|mtlb|brdm|aav|zbl|zsl|zbd|zsd|lav|pars|sprut/;
const roles = {
    heli: "heli", helicopter: "heli", boat: "boat", mbt: "tracked", heavyifv: "tracked",
    lightifv: "wheeled_med", apc: "wheeled_med", transport: "wheeled_med", logi: "wheeled_med",
    scout: "wheeled_fast", quadbike: "wheeled_fast"
};

function normalize(value) {
    return String(value || "").toLowerCase().replace(/[_ -]/g, "");
}

export function classifyVehicle(vehicle) {
    const hulls = [vehicle.rawType, vehicle.type].map(normalize);
    const kinds = [vehicle.spawnerSize, vehicle.vehType].map(normalize);
    const unsupported = { profile: "unsupported", amphibious: false };
    if ([...hulls, ...kinds].some(field => staticObject.test(field))) return unsupported;
    for (const hull of hulls) {
        const profile = chassis.find(([, pattern]) => pattern.test(hull))?.[0];
        if (profile) return { profile, amphibious: vehicle.isAmphibious ?? amphibiousHull.test(hull) };
    }
    for (const kind of kinds) {
        if (Object.hasOwn(roles, kind)) return { profile: roles[kind], amphibious: vehicle.isAmphibious ?? false };
    }
    return unsupported;
}
