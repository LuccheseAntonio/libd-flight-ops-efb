import { state, DB } from "./state.js";

let mapInstance = null;
let layerGroup = null;
let currentMapMode = "ACTIVE";
let isExpanded = false;
let callbacks = {
  onDispatchToDest: null,
  onDeadheadTo: null
};

function getAirportCoords(icao) {
  const apt = DB?.AIRPORTS?.[icao];
  if (!apt) return null;
  const lat = Number(apt.lat);
  const lon = Number(apt.lon ?? apt.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { ...apt, icao, lat, lon };
}

function buildGreatCircleArc(lat1, lon1, lat2, lon2, segments = 48) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;

  const phi1 = toRad(lat1);
  const lam1 = toRad(lon1);
  const phi2 = toRad(lat2);
  const lam2 = toRad(lon2);

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.pow(Math.sin((phi2 - phi1) / 2), 2) +
          Math.cos(phi1) * Math.cos(phi2) * Math.pow(Math.sin((lam2 - lam1) / 2), 2)
      )
    );

  if (d < 1e-6) {
    return [
      [lat1, lon1],
      [lat2, lon2]
    ];
  }

  const points = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const a = Math.sin((1 - f) * d) / Math.sin(d);
    const b = Math.sin(f * d) / Math.sin(d);
    const x = a * Math.cos(phi1) * Math.cos(lam1) + b * Math.cos(phi2) * Math.cos(lam2);
    const y = a * Math.cos(phi1) * Math.sin(lam1) + b * Math.cos(phi2) * Math.sin(lam2);
    const z = a * Math.sin(phi1) + b * Math.sin(phi2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    const lon = toDeg(Math.atan2(y, x));
    points.push([lat, lon]);
  }
  return points;
}

function buildAirportPopupHtml(apt, options = {}) {
  const { canDispatch = false, isCurrent = false } = options;
  const customTag = apt.customScenery
    ? `<span style="color:#34d399;font-size:10px;">[CUSTOM SCENERY]</span>`
    : `<span style="color:#94a3b8;font-size:10px;">[DEFAULT]</span>`;

  let actionsHtml = "";
  if (isCurrent) {
    actionsHtml = `<div style="margin-top:6px;font-size:10px;color:#34d399;">● Posizione attuale</div>`;
  } else {
    const btns = [];
    if (canDispatch) {
      btns.push(
        `<button type="button" data-map-dispatch="${apt.icao}" style="padding:3px 7px;border-radius:4px;background:#f59e0b;color:#090d16;font-weight:700;font-size:10px;cursor:pointer;">Dispatch Qui</button>`
      );
    }
    btns.push(
      `<button type="button" data-map-deadhead="${apt.icao}" style="padding:3px 7px;border-radius:4px;background:#1e293b;color:#38bdf8;border:1px solid #334155;font-size:10px;cursor:pointer;">Deadhead</button>`
    );
    actionsHtml = `<div style="margin-top:8px;display:flex;gap:6px;">${btns.join("")}</div>`;
  }

  return `
    <div style="min-width:155px;line-height:1.35;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
        <strong style="font-size:13px;color:#f8fafc;">${apt.icao}</strong>
        ${customTag}
      </div>
      <div style="font-size:11px;color:#cbd5e1;margin-top:2px;">${apt.name || apt.city || ""}</div>
      <div style="font-size:10px;color:#64748b;">${apt.city || ""}</div>
      ${actionsHtml}
    </div>
  `;
}

function createAirportMarker(apt, color, radius = 6, popupOptions = {}) {
  const marker = L.circleMarker([apt.lat, apt.lon], {
    radius,
    color: "#0f172a",
    weight: 1.5,
    fillColor: color,
    fillOpacity: 0.95
  });
  marker.bindPopup(buildAirportPopupHtml(apt, popupOptions));
  return marker;
}

function getAllRoutesList() {
  const commercial = Array.isArray(DB?.ROUTES) ? DB.ROUTES : [];
  const ga = Array.isArray(DB?.GA_ROUTES)
    ? DB.GA_ROUTES
    : Array.isArray(window.GA_ROUTES)
    ? window.GA_ROUTES
    : [];
  return [...commercial, ...ga];
}

function renderActiveFlightLayer(boundsPoints) {
  const footerEl = document.getElementById("map-footer-info");
  const flight = state.activeFlight;
  if (!flight) return;

  const orig = getAirportCoords(flight.orig);
  const dest = getAirportCoords(flight.dest);
  const altn = flight.altn ? getAirportCoords(flight.altn) : null;

  if (orig && dest) {
    const mainArc = buildGreatCircleArc(orig.lat, orig.lon, dest.lat, dest.lon);
    L.polyline(mainArc, {
      color: "#fbbf24",
      weight: 2.5,
      opacity: 0.9
    }).addTo(layerGroup);
    boundsPoints.push([orig.lat, orig.lon], [dest.lat, dest.lon]);
  }

  if (dest && altn) {
    const altnArc = buildGreatCircleArc(dest.lat, dest.lon, altn.lat, altn.lon, 24);
    L.polyline(altnArc, {
      color: "#38bdf8",
      weight: 1.75,
      dashArray: "5, 6",
      opacity: 0.8
    }).addTo(layerGroup);
    boundsPoints.push([altn.lat, altn.lon]);
  }

  if (orig) {
    createAirportMarker(orig, "#34d399", 7, {
      isCurrent: orig.icao === state.currentLocation
    }).addTo(layerGroup);
  }
  if (dest) {
    createAirportMarker(dest, "#fbbf24", 7, {
      canDispatch: false,
      isCurrent: dest.icao === state.currentLocation
    }).addTo(layerGroup);
  }
  if (altn) {
    createAirportMarker(altn, "#38bdf8", 5.5, {
      canDispatch: true,
      isCurrent: altn.icao === state.currentLocation
    }).addTo(layerGroup);
  }

  if (footerEl) {
    footerEl.textContent = `Volo attivo: ${flight.orig} → ${flight.dest}${
      flight.altn ? ` (ALTN: ${flight.altn})` : ""
    }`;
  }
}

function renderNetworkLayer(boundsPoints) {
  const footerEl = document.getElementById("map-footer-info");
  const curIcao = state.currentLocation || "LIBD";
  const curApt = getAirportCoords(curIcao);
  const allRoutes = getAllRoutesList();

  const reachableDests = new Set();
  allRoutes.forEach((r) => {
    if (r.orig === curIcao && r.dest) {
      reachableDests.add(r.dest);
    }
  });

  if (curApt) {
    boundsPoints.push([curApt.lat, curApt.lon]);
    reachableDests.forEach((destIcao) => {
      const destApt = getAirportCoords(destIcao);
      if (!destApt) return;
      const arc = buildGreatCircleArc(curApt.lat, curApt.lon, destApt.lat, destApt.lon, 36);
      L.polyline(arc, {
        color: "#38bdf8",
        weight: 1.6,
        opacity: 0.55
      }).addTo(layerGroup);
      boundsPoints.push([destApt.lat, destApt.lon]);
    });
  }

  Object.keys(DB?.AIRPORTS || {}).forEach((icao) => {
    const apt = getAirportCoords(icao);
    if (!apt) return;
    const isCur = icao === curIcao;
    const isReachable = reachableDests.has(icao);
    const color = isCur ? "#34d399" : isReachable ? "#fbbf24" : "#64748b";
    const radius = isCur ? 7.5 : isReachable ? 5.5 : 4;

    createAirportMarker(apt, color, radius, {
      canDispatch: isReachable,
      isCurrent: isCur
    }).addTo(layerGroup);
  });

  if (footerEl) {
    footerEl.textContent = `${reachableDests.size} destinazioni dirette da ${curIcao} • Clicca un aeroporto per azioni`;
  }
}

function renderLogbookLayer(boundsPoints) {
  const footerEl = document.getElementById("map-footer-info");
  const logs = state.logbook || [];

  if (logs.length === 0) {
    const home = getAirportCoords(state.currentLocation || "LIBD");
    if (home) {
      createAirportMarker(home, "#34d399", 7, { isCurrent: true }).addTo(layerGroup);
      boundsPoints.push([home.lat, home.lon]);
    }
    if (footerEl) {
      footerEl.textContent = "Nessun volo nello storico: completa una tratta per tracciarla";
    }
    return;
  }

  const pairCounts = {};
  const visitedIcaos = new Set();

  logs.forEach((entry) => {
    if (!entry.orig || !entry.dest) return;
    visitedIcaos.add(entry.orig);
    visitedIcaos.add(entry.dest);
    const key = [entry.orig, entry.dest].sort().join("-");
    pairCounts[key] = (pairCounts[key] || 0) + 1;
  });

  Object.entries(pairCounts).forEach(([key, count]) => {
    const [icaoA, icaoB] = key.split("-");
    const aptA = getAirportCoords(icaoA);
    const aptB = getAirportCoords(icaoB);
    if (!aptA || !aptB) return;

    const arc = buildGreatCircleArc(aptA.lat, aptA.lon, aptB.lat, aptB.lon, 36);
    L.polyline(arc, {
      color: count > 1 ? "#fbbf24" : "#34d399",
      weight: Math.min(4.5, 1.8 + count * 0.5),
      opacity: 0.78
    }).addTo(layerGroup);
  });

  visitedIcaos.forEach((icao) => {
    const apt = getAirportCoords(icao);
    if (!apt) return;
    const isCur = icao === state.currentLocation;
    createAirportMarker(apt, isCur ? "#34d399" : "#38bdf8", isCur ? 7 : 5.5, {
      canDispatch: !isCur,
      isCurrent: isCur
    }).addTo(layerGroup);
    boundsPoints.push([apt.lat, apt.lon]);
  });

  if (footerEl) {
    footerEl.textContent = `Storico: ${logs.length} voli completati su ${visitedIcaos.size} aeroporti`;
  }
}

export function updateMapView() {
  if (!mapInstance || !layerGroup) return;
  layerGroup.clearLayers();

  const boundsPoints = [];
  if (currentMapMode === "NETWORK") {
    renderNetworkLayer(boundsPoints);
  } else if (currentMapMode === "LOGBOOK") {
    renderLogbookLayer(boundsPoints);
  } else {
    renderActiveFlightLayer(boundsPoints);
  }

  if (boundsPoints.length >= 2) {
    mapInstance.fitBounds(boundsPoints, { padding: [36, 36], maxZoom: 7 });
  } else if (boundsPoints.length === 1) {
    mapInstance.setView(boundsPoints[0], 6);
  }
}

export function setMapMode(mode) {
  currentMapMode = mode || "ACTIVE";
  document.querySelectorAll(".map-mode-btn").forEach((btn) => {
    const active = btn.getAttribute("data-map-mode") === currentMapMode;
    btn.className = active
      ? "map-mode-btn px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-semibold transition"
      : "map-mode-btn px-2 py-0.5 rounded text-slate-400 hover:text-slate-200 transition";
  });
  updateMapView();
}

export function toggleMapHeight() {
  const mapEl = document.getElementById("flight-map");
  if (!mapEl || !mapInstance) return;
  isExpanded = !isExpanded;
  mapEl.classList.toggle("h-[320px]", !isExpanded);
  mapEl.classList.toggle("h-[520px]", isExpanded);
  setTimeout(() => {
    mapInstance.invalidateSize();
  }, 320);
}

export function initMap(opts = {}) {
  callbacks = { ...callbacks, ...opts };
  const mapEl = document.getElementById("flight-map");
  if (!mapEl || typeof L === "undefined") return;

  mapInstance = L.map(mapEl, {
    center: [41.1389, 16.7606],
    zoom: 5,
    zoomControl: true
  });

 L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    {
      attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
      maxZoom: 16
    }
  ).addTo(mapInstance);

  L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    {
      maxZoom: 16
    }
  ).addTo(mapInstance);

  layerGroup = L.layerGroup().addTo(mapInstance);

  mapEl.addEventListener("click", (e) => {
    const dispatchBtn = e.target.closest("[data-map-dispatch]");
    if (dispatchBtn) {
      const icao = dispatchBtn.getAttribute("data-map-dispatch");
      mapInstance.closePopup();
      if (typeof callbacks.onDispatchToDest === "function") {
        callbacks.onDispatchToDest(icao);
      }
      return;
    }

    const dhBtn = e.target.closest("[data-map-deadhead]");
    if (dhBtn) {
      const icao = dhBtn.getAttribute("data-map-deadhead");
      mapInstance.closePopup();
      if (typeof callbacks.onDeadheadTo === "function") {
        callbacks.onDeadheadTo(icao);
      }
    }
  });

  updateMapView();
}