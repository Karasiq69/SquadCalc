const staticObject = /emplace|tripod|deployable|baseplate|bunker|static|ammocrate|soundspline|^bpzis3|^bp(?:tow|hmg|mortar)|^saviewctrl/;
const chassis = [
    ["heli", /heli|mi8|mi17|mi24|uh60|uh1|ah\d|ch146|(?<!q[jl])z8(?!\d)|z9a|sa330|loach|raven|nh90|mrh90/],
    ["boat", /rhib|boat|pbx/],
    ["wheeled_fast", /luwv|luvw|cpv|tapv|tigr|matv|hmmwv|humvee|lppv|csk|cobra|technical|simir|brdm|quad|bike|motorcycle|jeep|pmv|bushmaster|caiman|cougar|minsk|m1151|m1097|lmtv|gwagon|kozak|safir|lynxatv/],
    ["tracked", /mtlb|btrd|btrzd|btrmdm|m113|fv432|aav|bmp|bmd|bradley|warrior|zbd|zsd|sprut|t72|t62|t64|t90|m1a|abrams|leopard|challenger|ztz|m60|fv510|bvp|fv107|fv4034|acv15|bfv|m7a3|m1064|ztd05|^(?:bp)?2a6/],
    ["wheeled_med", /ural|kamaz|m939|^(?:bp)?man|msvs|ctm|btr80|btr82|btr4|stryker|lav|coyote|zbl|zsl|pars|m1126|m1128|vab|boxer|truck|logi|kraz|bm21|wz551|m1117|(?:us|caf|wpmc)util/],
];
const amphibiousHull = /btr80|btr82|btr4|btrd|btrzd|bmp|bmd|mtlb|brdm|aav|zbl|zsl|zbd|zsd|ztd05|lav|pars|sprut/;
const hullFamilies = {
    wheeled_med: [
        ["kamaz", /kamaz/], ["ural", /ural/], ["m939", /m939/], ["man", /^(?:bp)?man|manhx/],
        ["msvs", /msvs/], ["ctm", /ctm/], ["kraz", /kraz/],
        ["btr82", /btr82/], ["btr80", /btr80/], ["btr4", /btr4/],
        ["stryker", /stryker|m1126|m1128/], ["lav", /lav|aslav|coyote/], ["zbl", /zbl|zsl/],
        ["vab", /vab/], ["pars", /pars/], ["boxer", /boxer/]
    ],
    wheeled_fast: [
        ["tigr", /tigr/], ["kozak", /kozak/], ["matv", /matv/], ["brdm", /brdm/],
        ["m1151", /m1151|hmmwv|humvee/], ["tapv", /tapv/], ["lppv", /lppv/],
        ["pmv", /pmv|bushmaster/], ["luvw", /luvw|luwv/], ["cpv", /cpv/], ["technical", /technical|simir|pickup/],
        ["quad", /quad/], ["minsk", /minsk|bike|motorcycle/]
    ],
    tracked: [
        ["mtlb", /mtlb/], ["btrd", /btrd|btrzd|btrmdm/], ["m113", /m113/], ["fv432", /fv432/], ["aav", /aav/],
        ["bmp", /bmp/], ["bmd", /bmd/], ["bradley", /bradley|bfv|m7a3/],
        ["warrior", /warrior|fv510/], ["zbd", /zbd|zsd|ztd05/],
        ["t72", /t72/], ["t90", /t90/], ["t62", /t62/],
        ["abrams", /abrams|m1a/], ["leopard", /leopard|^(?:bp)?2a6/], ["challenger", /challenger|fv4034/], ["ztz", /ztz/]
    ]
};
const roles = {
    heli: "heli", helicopter: "heli", boat: "boat", mbt: "tracked", heavyifv: "tracked",
    lightifv: "wheeled_med", apc: "wheeled_med", transport: "wheeled_med", logi: "wheeled_med",
    scout: "wheeled_fast", quadbike: "wheeled_fast"
};

function normalize(value) {
    return String(value || "").toLowerCase().replace(/[_ -]/g, "");
}

function matchHull(hulls, profile) {
    const families = hullFamilies[profile];
    if (!families) return null;
    for (const value of hulls) {
        const hit = families.find(([, pattern]) => pattern.test(value))?.[0];
        if (hit) return hit;
    }
    return null;
}

export function classifyVehicle(vehicle) {
    const hulls = [vehicle.rawType, vehicle.type].map(normalize);
    const kinds = [vehicle.spawnerSize, vehicle.vehType].map(normalize);
    const unsupported = { profile: "unsupported", amphibious: false, hull: null };
    if ([...hulls, ...kinds].some(field => staticObject.test(field))) return unsupported;
    for (const hull of hulls) {
        const profile = chassis.find(([, pattern]) => pattern.test(hull))?.[0];
        if (profile) return { profile, amphibious: vehicle.isAmphibious ?? amphibiousHull.test(hull), hull: matchHull(hulls, profile) };
    }
    for (const kind of kinds) {
        if (Object.hasOwn(roles, kind)) return { profile: roles[kind], amphibious: vehicle.isAmphibious ?? false, hull: matchHull(hulls, roles[kind]) };
    }
    return unsupported;
}
