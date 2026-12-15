/**
 * One simple dark basemap for every map in the app.
 *
 * Only roads, street names, water and parks are drawn. Points of interest, gas
 * stations, place labels, transit icons, landmarks, indoor layers, admin
 * boundaries and every 3D object/building are switched off, so routes, cars and
 * pins are the brightest things on the map.
 */
export const SIMPLE_MAP_STYLE = "mapbox://styles/mapbox/standard";

export const SIMPLE_MAP_CONFIG = {
  basemap: {
    lightPreset: "night",
    show3dObjects: false,
    show3dBuildings: false,
    show3dFacades: false,
    show3dTrees: false,
    show3dLandmarks: false,
    showLandmarkIcons: false,
    showLandmarkIconLabels: false,
    showPlaceLabels: false,
    showRoadLabels: true,
    showTransitLabels: false,
    showPointOfInterestLabels: false,
    showIndoor: false,
    showIndoorLabels: false,
    showAdminBoundaries: false,
    colorLand: "#16242e",
    colorWater: "#123a54",
    colorGreenspace: "#19493a",
    colorBuildings: "#2b3f4c",
    colorRoads: "#3d5463",
    colorTrunks: "#496575",
    colorMotorways: "#547386",
    colorPlaceLabels: "#cbd8de",
    colorRoadLabels: "#dbe6eb",
    roadsBrightness: 0.9,
  },
};

/** Bright brand cyan for cars, pins and highlights on the dark map. */
export const MAP_BRAND = "#50ceeb";

/** Glowing blue route, in three passes: bloom, halo and near-white core. */
export const ROUTE_BLUE = "#1e7fff";
export const ROUTE_BLUE_HALO = "#3aa0ff";
export const ROUTE_CORE = "#eaf7ff";
