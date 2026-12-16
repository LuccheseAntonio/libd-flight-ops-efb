import {
  AIRPORT_COORDS,
  calculateDistanceNm,
  calculateDeadheadCost
} from "./config.js";
import { state, DB, saveState } from "./state.js";

let mapInstance = null;
let layerGroup = null;
let isExpanded = false;
let mapCallbacks = {
  onDispatchToDest: null,
  onDeadheadTo: null
};

function computeGreatCirclePoints(c1, c2, steps = 40) {
  if (!c1 || !c2) return [];
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;

  const lat1 = toRad(c1.lat);
  const lon1 = toRad(c1.lon);
  const lat2 = toRad(c2.lat);
  const lon2 = toRad(c2.lon);

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.pow(Math.sin((lat1 - lat2) / 2), 2) +
          Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin((lon1 - lon2) / 2), 2)
      )
    );

  if (d === 0) return [[c1.lat, c1.lon]];

  const points = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    const lon = toDeg(Math.atan2(y, x));
    points.push([lat, lon]);
  }
  return points;
}

function createPinIcon(colorHex, size = 12, pulse = false) {
  const ring = pulse
    ? `<span style="position:absolute;inset:-4px;border-radius:9999px;border:2px solid ${colorHex};opacity:0.65;"></span>`
    : "";
  return window.L.divIcon({
    className: "custom-efb-pin",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="position:relative;width:${size}px;height:${size}px;border-radius:9999px;background:${colorHex};border:2px solid #080d17;box-shadow:0 0 8px ${colorHex};">${ring}</div>`
  });
}

function buildAirportPopupHtml(icao, context = "NETWORK") {
  const apt = DB?.AIRPORTS?.[icao] || { icao, name: icao, city: icao, customScenery: false, elev: 0, rwyMaxM: 3000 };
  const isHere = icao === state.currentLocation;
  const { distanceNm, cost } = calculateDeadheadCost(state.currentLocation, icao);
  const directRoutes = (DB?.ROUTES || []).filter((r) => r.orig === state.currentLocation && r.dest === icao);

  const sceneryTag = apt.customScenery
    ? `<span style="color:#34d399;font-size:10px;">★ ${apt.sceneryDev || "Custom"}</span>`
    : `<span style="color:#94a3b8;font-size:10px;">Default MSFS</span>`;

  let actionsHtml = "";
  if (isHere) {
    actionsHtml = `<div style="margin-top:6px;padding:3px 6px;border-radius:4px;background:rgba(16,185,129,0.15);color:#6ee7b7;font-size:10px;text-align:center;">Posizione Attuale</div>`;
  } else {
    const dispatchBtn =
      directRoutes.length > 0
        ? `<button type="button" data-map-dispatch="${icao}" style="width:100%;margin-top:6px;padding:4px 8px;border-radius:4px;background:#06b6d4;color:#080d17;font-weight:700;font-size:10px;cursor:pointer;">
             ✈ Vola qui (${directRoutes.length} tratte)
           </button>`
        : `<div style="margin-top:5px;font-size:10px;color:#64748b;">Nessun volo diretto da ${state.currentLocation}</div>`;

    const dhBtn = `<button type="button" data-map-dh="${icao}" style="width:100%;margin-top:4px;padding:4px 8px;border-radius:4px;background:#1e293b;border:1px solid #f59e0b66;color:#fbbf24;font-weight:600;font-size:10px;cursor:pointer;">
        🎫 Deadhead (-€ ${cost})
      </button>`;

    actionsHtml = dispatchBtn + dhBtn;
  }

  return `
    <div style="min-width:175px;font-family:'JetBrains Mono',monospace;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <strong style="font-size:13px;color:#f8fafc;">${apt.icao}</strong>
        ${sceneryTag}
      </div>
      <div style="font-size:11px;color:#cbd5e1;margin-top:2px;">${apt.city} — ${apt.name}</div>
      <div style="font-size:10px;color:#94a3b8;margin-top:3px;">
        RWY ${apt.rwyMaxM}m • Elev ${apt.elev}ft${!isHere ? ` • ${distanceNm} NM` : ""}
      </div>
      ${actionsHtml}
    </div>
  `;
}

export function initMap(callbacks = {}) {
  mapCallbacks = { ...mapCallbacks, ...callbacks };
  const container = document.getElementById("flight-map");
  if (!container) return;

  if (!window.L) {
    container.innerHTML = `<div class="h-full flex items-center justify-center text-xs font-mono text-slate-500 p-4 text-center">Mappa offline (Leaflet CDN non raggiungibile). Calcoli distanza NM e Deadhead comunque attivi.</div>`;
    return;
  }

  mapInstance = window.L.map("flight-map", {
    center: [45.8, 11.5],
    zoom: 5,
    zoomControl: true
  });

  window.L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    subdomains: "abcd",
    maxZoom: 12,
    minZoom: 3
  }).addTo(mapInstance);

  layerGroup = window.L.layerGroup().addTo(mapInstance);

  // Delega click sui pulsanti interni ai popup Leaflet
  container.addEventListener("click", (e) => {
    const dispBtn = e.target.closest("[data-map-dispatch]");
    if (dispBtn) {
      const destIcao = dispBtn.getAttribute("data-map-dispatch");
      mapInstance.closePopup();
      if (typeof mapCallbacks.onDispatchToDest === "function") {
        mapCallbacks.onDispatchToDest(destIcao);
      }
      return;
    }

    const dhBtn = e.target.closest("[data-map-dh]");
    if (dhBtn) {
      const targetIcao = dhBtn.getAttribute("data-map-dh");
      mapInstance.closePopup();
      if (typeof mapCallbacks.onDeadheadTo === "function") {
        mapCallbacks.onDeadheadTo(targetIcao);
      }
    }
  });

  renderMapModeButtons();
  updateMapView();
}

export function renderMapModeButtons() {
  const mode = state.mapMode || "ACTIVE";
  document.querySelectorAll("#map-mode-group .map-mode-btn").forEach((btn) => {
    const btnMode = btn.getAttribute("data-map-mode");
    btn.className =
      btnMode === mode
        ? "map-mode-btn px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-semibold transition"
        : "map-mode-btn px-2 py-0.5 rounded text-slate-400 hover:text-slate-200 transition";
  });
}

export function setMapMode(mode) {
  state.mapMode = mode;
  saveState();
  renderMapModeButtons();
  updateMapView();
}

export function toggleMapHeight() {
  const container = document.getElementById("flight-map");
  if (!container) return;
  isExpanded = !isExpanded;
  container.style.height = isExpanded ? "480px" : "320px";
  if (mapInstance) {
    setTimeout(() => mapInstance.invalidateSize(), 310);
  }
}

export function updateMapView() {
  if (!mapInstance || !layerGroup || !window.L) return;
  layerGroup.clearLayers();

  const mode = state.mapMode || "ACTIVE";
  const footerInfo = document.getElementById("map-footer-info");

  if (mode === "ACTIVE" && state.activeFlight) {
    const { orig, dest, altn, airlineIcao, fltNum } = state.activeFlight;
    const cOrig = AIRPORT_COORDS[orig];
    const cDest = AIRPORT_COORDS[dest];
    const cAltn = AIRPORT_COORDS[altn];

    const boundsPoints = [];

    if (cOrig && cDest) {
      const arc = computeGreatCirclePoints(cOrig, cDest, 48);
      window.L.polyline(arc, {
        color: "#f59e0b",
        weight: 3,
        opacity: 0.9
      }).addTo(layerGroup);
      boundsPoints.push([cOrig.lat, cOrig.lon], [cDest.lat, cDest.lon]);
    }

    if (cDest && cAltn) {
      const altnArc = computeGreatCirclePoints(cDest, cAltn, 24);
      window.L.polyline(altnArc, {
        color: "#38bdf8",
        weight: 1.8,
        dashArray: "5, 6",
        opacity: 0.75
      }).addTo(layerGroup);
      boundsPoints.push([cAltn.lat, cAltn.lon]);
    }

    if (cOrig) {
      window.L.marker([cOrig.lat, cOrig.lon], { icon: createPinIcon("#10b981", 13, false) })
        .bindPopup(buildAirportPopupHtml(orig, "ACTIVE"))
        .addTo(layerGroup);
    }
    if (cDest) {
      window.L.marker([cDest.lat, cDest.lon], { icon: createPinIcon("#f59e0b", 14, true) })
        .bindPopup(buildAirportPopupHtml(dest, "ACTIVE"))
        .addTo(layerGroup);
    }
    if (cAltn) {
      window.L.marker([cAltn.lat, cAltn.lon], { icon: createPinIcon("#38bdf8", 10, false) })
        .bindPopup(buildAirportPopupHtml(altn, "ACTIVE"))
        .addTo(layerGroup);
    }

    if (boundsPoints.length >= 2) {
      mapInstance.fitBounds(boundsPoints, { padding: [45, 45], maxZoom: 7 });
    }

    const distNm = calculateDistanceNm(orig, dest);
    if (footerInfo) {
      footerInfo.textContent = `Rotta attiva ${airlineIcao}${fltNum}: ${orig} → ${dest} (${distNm} NM) • ALTN ${altn}`;
    }
    return;
  }

  if (mode === "NETWORK") {
    const here = state.currentLocation;
    const cHere = AIRPORT_COORDS[here];
    const routesFromHere = (DB?.ROUTES || []).filter((r) => r.orig === here);
    const uniqueDests = [...new Set(routesFromHere.map((r) => r.dest))];
    const boundsPoints = [];

    if (cHere) {
      boundsPoints.push([cHere.lat, cHere.lon]);
      window.L.marker([cHere.lat, cHere.lon], { icon: createPinIcon("#10b981", 15, true) })
        .bindPopup(buildAirportPopupHtml(here, "NETWORK"))
        .addTo(layerGroup);
    }

    // Mostra tutte le destinazioni raggiungibili con arco sottile
    uniqueDests.forEach((destIcao) => {
      const cDest = AIRPORT_COORDS[destIcao];
      if (!cHere || !cDest) return;
      const apt = DB?.AIRPORTS?.[destIcao];
      const isCustom = Boolean(apt?.customScenery);

      const arc = computeGreatCirclePoints(cHere, cDest, 30);
      window.L.polyline(arc, {
        color: isCustom ? "#06b6d4" : "#64748b",
        weight: isCustom ? 1.8 : 1.2,
        opacity: isCustom ? 0.65 : 0.4
      }).addTo(layerGroup);

      window.L.marker([cDest.lat, cDest.lon], {
        icon: createPinIcon(isCustom ? "#f59e0b" : "#94a3b8", isCustom ? 11 : 9, false)
      })
        .bindPopup(buildAirportPopupHtml(destIcao, "NETWORK"))
        .addTo(layerGroup);

      boundsPoints.push([cDest.lat, cDest.lon]);
    });

    // Mostra anche gli altri aeroporti del database non collegati direttamente per permettere Deadhead
    Object.keys(AIRPORT_COORDS).forEach((icao) => {
      if (icao === here || uniqueDests.includes(icao)) return;
      const cOther = AIRPORT_COORDS[icao];
      window.L.marker([cOther.lat, cOther.lon], {
        icon: createPinIcon("#475569", 7, false)
      })
        .bindPopup(buildAirportPopupHtml(icao, "NETWORK"))
        .addTo(layerGroup);
    });

    if (boundsPoints.length >= 2) {
      mapInstance.fitBounds(boundsPoints, { padding: [35, 35], maxZoom: 6 });
    }

    if (footerInfo) {
      footerInfo.textContent = `Da ${here}: ${uniqueDests.length} destinazioni dirette (${routesFromHere.length} voli) • Clicca un pin per volare o fare Deadhead`;
    }
    return;
  }

  if (mode === "LOGBOOK") {
    const logs = state.logbook || [];
    if (logs.length === 0) {
      const cHere = AIRPORT_COORDS[state.currentLocation] || AIRPORT_COORDS.LIBD;
      mapInstance.setView([cHere.lat, cHere.lon], 5);
      if (footerInfo) {
        footerInfo.textContent = "Nessun volo nel Logbook da visualizzare sulla mappa.";
      }
      return;
    }

    const pairCounts = {};
    const visited = new Set();
    logs.forEach((entry) => {
      if (!entry.orig || !entry.dest) return;
      visited.add(entry.orig);
      visited.add(entry.dest);
      const key = [entry.orig, entry.dest].sort().join("-");
      pairCounts[key] = (pairCounts[key] || 0) + 1;
    });

    const boundsPoints = [];
    Object.entries(pairCounts).forEach(([key, count]) => {
      const [a, b] = key.split("-");
      const cA = AIRPORT_COORDS[a];
      const cB = AIRPORT_COORDS[b];
      if (!cA || !cB) return;

      const arc = computeGreatCirclePoints(cA, cB, 36);
      window.L.polyline(arc, {
        color: "#10b981",
        weight: Math.min(5, 1.8 + count * 0.7),
        opacity: 0.8
      }).addTo(layerGroup);
    });

    visited.forEach((icao) => {
      const c = AIRPORT_COORDS[icao];
      if (!c) return;
      const isHere = icao === state.currentLocation;
      window.L.marker([c.lat, c.lon], {
        icon: createPinIcon(isHere ? "#f59e0b" : "#10b981", isHere ? 13 : 10, isHere)
      })
        .bindPopup(buildAirportPopupHtml(icao, "LOGBOOK"))
        .addTo(layerGroup);
      boundsPoints.push([c.lat, c.lon]);
    });

    if (boundsPoints.length >= 2) {
      mapInstance.fitBounds(boundsPoints, { padding: [40, 40], maxZoom: 6 });
    }

    if (footerInfo) {
      footerInfo.textContent = `Network volato: ${logs.length} tratte completate su ${visited.size} aeroporti`;
    }
  }
}