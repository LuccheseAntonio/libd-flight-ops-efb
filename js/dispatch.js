import {
  MEL_SCENARIOS,
  GA_MEL_SCENARIOS,
  DEFAULT_CHECKLIST,
  calculateDistanceNm,
  calculateInitialBearing,
  calculateDeadheadCost,
  pad2,
  randomInt,
  showToast
} from "./config.js";
import { state, DB, saveState, recordDeadheadTransfer } from "./state.js";
import {
  getAutoFlightType,
  computeRealScheduledTimes,
  computeImmediateTimes
} from "./schedule.js";
import { buildSimBriefUrl, renderSimBriefOfpPanel } from "./simbrief.js";
import { fetchLiveMetars } from "./metar.js";
import { renderTelemetry, resetDebriefForm } from "./career.js";
import { updateMapView } from "./map.js";

let pendingDeadheadTarget = null;

export function populateLocationOverrideSelector() {
  const select = document.getElementById("select-change-location");
  if (!select) return;

  const airports = Object.values(DB.AIRPORTS).sort((a, b) => {
    if (a.icao === "LIBD") return -1;
    if (b.icao === "LIBD") return 1;
    return a.icao.localeCompare(b.icao);
  });

  select.innerHTML = `<option value="">-- Acquista biglietto Deadhead per... --</option>`;
  airports.forEach((apt) => {
    const opt = document.createElement("option");
    opt.value = apt.icao;
    if (apt.icao === state.currentLocation) {
      opt.disabled = true;
      opt.textContent = `${apt.icao} — ${apt.city} (Posizione attuale)`;
    } else {
      const { distanceNm, cost } = calculateDeadheadCost(state.currentLocation, apt.icao);
      const star = apt.customScenery ? " ★" : "";
      opt.textContent = `${apt.icao} — ${apt.city} (${distanceNm} NM • -€ ${cost})${star}`;
    }
    select.appendChild(opt);
  });
}

export function populateFleetFilter() {
  const select = document.getElementById("select-fleet");
  select.innerHTML = `<option value="ALL">Tutta la Flotta</option>`;
  Object.values(DB.FLEET).forEach((aircraft) => {
    const opt = document.createElement("option");
    opt.value = aircraft.id;
    opt.textContent = `${aircraft.id} — ${aircraft.addon} (${aircraft.role})`;
    select.appendChild(opt);
  });
}

export function populateDestFilter() {
  const select = document.getElementById("select-dest");
  if (!select) return;

  const routesFromHere = DB.ROUTES.filter((r) => r.orig === state.currentLocation);
  const destCounts = {};
  routesFromHere.forEach((r) => {
    destCounts[r.dest] = (destCounts[r.dest] || 0) + 1;
  });

  const destIcaos = Object.keys(destCounts).sort((a, b) => {
    if (a === "LIBD") return -1;
    if (b === "LIBD") return 1;
    return a.localeCompare(b);
  });

  select.innerHTML = `<option value="ALL">Tutte (Auto)</option>`;
  destIcaos.forEach((icao) => {
    const apt = DB.AIRPORTS[icao];
    const star = apt?.customScenery ? " ★" : "";
    const opt = document.createElement("option");
    opt.value = icao;
    opt.textContent = `${icao} — ${apt?.city || icao} (${destCounts[icao]})${star}`;
    select.appendChild(opt);
  });
}

export function populateManualRouteSelector() {
  const select = document.getElementById("select-manual-route");
  const routesFromHere = DB.ROUTES.filter((r) => r.orig === state.currentLocation);

  select.innerHTML = `<option value="">-- Seleziona tratta da ${state.currentLocation} (${routesFromHere.length} disp.) --</option>`;

  routesFromHere.forEach((r) => {
    const destApt = DB.AIRPORTS[r.dest];
    const fleet = DB.FLEET[r.fleetId];
    const sceneryTag = destApt?.customScenery ? "★" : "";
    const nextTime = computeRealScheduledTimes(r.schedTimes, r.durationMin);
    const timeTag = nextTime.selectedSlot
      ? `${nextTime.selectedSlot}${nextTime.isNextDay ? "+1g" : ""}`
      : "";
    const opt = document.createElement("option");
    opt.value = r.id;
    opt.textContent = `[${r.type}] ${r.orig}→${r.dest} (${destApt?.city || r.dest}) • ${r.airlineIcao}${r.fltNum} • ${fleet?.id} • ${timeTag} ${sceneryTag}`;
    select.appendChild(opt);
  });
}

function pickWeightedRoute(candidates, prioritizeSoonest = false) {
  const pool = [];
  candidates.forEach((route) => {
    const destApt = DB.AIRPORTS[route.dest];
    let weight = destApt && destApt.customScenery ? 3 : 1;

    if (prioritizeSoonest && Array.isArray(route.schedTimes) && route.schedTimes.length > 0) {
      const t = computeRealScheduledTimes(route.schedTimes, route.durationMin);
      if (t.minutesUntilDep <= 90) weight += 4;
      else if (t.minutesUntilDep <= 180) weight += 2;
    }

    for (let i = 0; i < weight; i++) {
      pool.push(route);
    }
  });
  return pool[Math.floor(Math.random() * pool.length)];
}

function buildFerryFallbackRoute(origIcao) {
  return {
    id: "FERRY_LIBD",
    type: "PAX",
    airline: "ITA Airways (Positioning)",
    airlineIcao: "ITY",
    fltNum: "9001",
    callsign: "ITARROW 9001",
    orig: origIcao,
    dest: "LIBD",
    altn: "LIRF",
    fleetId: "A320",
    livery: "ITA Airways",
    durationMin: 110,
    paxRange: [0, 0],
    cargoKgRange: [500, 1000],
    ci: 20,
    schedTimes: [],
    opsNote: "Volo ferry di riposizionamento aeromobile verso l'hub principale di Bari-Palese (LIBD)."
  };
}

function instantiateFlight(tpl) {
  const pax = tpl.type === "CARGO" ? 0 : randomInt(tpl.paxRange[0], tpl.paxRange[1]);
  const cargoKg = randomInt(tpl.cargoKgRange[0], tpl.cargoKgRange[1]);
  const regMatch = tpl.livery.match(/\(([A-Z0-9]{1,2}-[A-Z0-9]{3,5})/);
  const reg = tpl.type === "GA" ? tpl.callsign : regMatch ? regMatch[1] : "";
  const schedTimes = Array.isArray(tpl.schedTimes) ? [...tpl.schedTimes] : [];

  const times =
    state.scheduleMode === "REAL" && schedTimes.length > 0
      ? computeRealScheduledTimes(schedTimes, tpl.durationMin)
      : computeImmediateTimes(tpl.durationMin);

  let mel = null;
  if (state.melEnabled && Math.random() < 0.28) {
    const pool = tpl.type === "GA" ? GA_MEL_SCENARIOS : MEL_SCENARIOS;
    mel = structuredClone(pool[Math.floor(Math.random() * pool.length)]);
  }

  return {
    routeId: tpl.id,
    type: tpl.type,
    subCategory: tpl.subCategory || null,
    airline: tpl.airline,
    airlineIcao: tpl.airlineIcao,
    fltNum: tpl.fltNum,
    callsign: tpl.callsign,
    orig: tpl.orig,
    dest: tpl.dest,
    altn: tpl.altn,
    fleetId: tpl.fleetId,
    livery: tpl.livery,
    reg,
    durationMin: tpl.durationMin,
    pax,
    cargoKg,
    ci: tpl.ci,
    opsNote: tpl.opsNote,
    schedTimes,
    mel,
    checklist: { ...DEFAULT_CHECKLIST },
    ofp: null,
    ...times
  };
}

export function generateNewFlight(forcedRouteId = null) {
  const banner = document.getElementById("disp-fallback-banner");
  banner.classList.add("hidden");
  banner.textContent = "";

  const modeSelection = document.getElementById("select-mode").value;
  const destSelection = document.getElementById("select-dest")?.value || "ALL";
  const fleetSelection = document.getElementById("select-fleet").value;
  const isRealSchedule = state.scheduleMode === "REAL";

  let selectedTemplate = null;
  let fallbackReason = null;

  if (forcedRouteId) {
    selectedTemplate = DB.ROUTES.find((r) => r.id === forcedRouteId) || null;
  }

  if (!selectedTemplate) {
    const allDepartures = DB.ROUTES.filter((r) => r.orig === state.currentLocation);
    const currentApt = DB.AIRPORTS[state.currentLocation];
    const hasCommercialRoutes = allDepartures.some((r) => r.type !== "GA");

    const inferredMode =
      modeSelection === "AUTO" && fleetSelection !== "ALL" && DB.FLEET[fleetSelection]
        ? DB.FLEET[fleetSelection].role
        : modeSelection;

    const effectiveMode =
      inferredMode === "AUTO" && (!hasCommercialRoutes || currentApt?.gaHub)
        ? "GA"
        : inferredMode;

    if (effectiveMode === "AUTO" && isRealSchedule) {
      let pool = allDepartures.filter((r) => {
        const isCommercial = r.type !== "GA";
        const destMatch = destSelection === "ALL" || r.dest === destSelection;
        const fleetMatch = fleetSelection === "ALL" || r.fleetId === fleetSelection;
        return isCommercial && destMatch && fleetMatch;
      });

      if (pool.length === 0 && destSelection !== "ALL") {
        pool = allDepartures.filter((r) => r.dest === destSelection);
        if (pool.length > 0) {
          fallbackReason = `Per ${state.currentLocation} → ${destSelection} adattati tipologia/aeromobile alle tratte disponibili.`;
        }
      }
      if (pool.length === 0) pool = allDepartures;

      if (pool.length > 0) {
        if (pool.length > 1 && state.activeFlight) {
          const withoutCurrent = pool.filter((c) => c.id !== state.activeFlight.routeId);
          if (withoutCurrent.length > 0) pool = withoutCurrent;
        }

        const upcoming = pool.filter((r) => {
          const t = computeRealScheduledTimes(r.schedTimes, r.durationMin);
          return t.minutesUntilDep <= 240;
        });

        if (upcoming.length > 0) {
          selectedTemplate = pickWeightedRoute(upcoming, true);
        } else {
          const sortedByDep = [...pool].sort((a, b) => {
            const ta = computeRealScheduledTimes(a.schedTimes, a.durationMin).minutesUntilDep;
            const tb = computeRealScheduledTimes(b.schedTimes, b.durationMin).minutesUntilDep;
            return ta - tb;
          });
          selectedTemplate = pickWeightedRoute(sortedByDep.slice(0, Math.min(4, sortedByDep.length)), true);
        }
      }
    } else {
      const desiredType = effectiveMode === "AUTO" ? getAutoFlightType() : effectiveMode;

      let candidates = allDepartures.filter((r) => {
        const typeMatch = r.type === desiredType;
        const destMatch = destSelection === "ALL" || r.dest === destSelection;
        const fleetMatch = fleetSelection === "ALL" || r.fleetId === fleetSelection;
        return typeMatch && destMatch && fleetMatch;
      });

      if (candidates.length === 0 && destSelection !== "ALL") {
        const toDest = allDepartures.filter((r) => r.dest === destSelection);
        if (toDest.length > 0) {
          candidates = toDest;
          fallbackReason = `Per ${state.currentLocation} → ${destSelection} assegnata tratta ${candidates[0].type} disponibile.`;
        }
      }

      if (candidates.length === 0 && fleetSelection !== "ALL") {
        candidates = allDepartures.filter((r) => r.type === desiredType);
        if (candidates.length > 0) {
          fallbackReason = `Nessun volo ${desiredType} con ${fleetSelection} da ${state.currentLocation}: filtro aeromobile rilassato.`;
        }
      }

      if (candidates.length === 0 && allDepartures.length > 0) {
        candidates = allDepartures;
        fallbackReason = `Nessun volo ${desiredType} da ${state.currentLocation}: assegnata tratta ${candidates[0].type} disponibile.`;
      }

      if (candidates.length > 0) {
        if (candidates.length > 1 && state.activeFlight) {
          const withoutCurrent = candidates.filter((c) => c.id !== state.activeFlight.routeId);
          if (withoutCurrent.length > 0) candidates = withoutCurrent;
        }
        selectedTemplate = pickWeightedRoute(candidates, isRealSchedule);
      }
    }

    if (!selectedTemplate) {
      selectedTemplate = buildFerryFallbackRoute(state.currentLocation);
      fallbackReason = `Nessuna tratta disponibile da ${state.currentLocation}: generato volo ferry verso LIBD.`;
    }
  }

  if (fallbackReason) {
    banner.textContent = `⚠ DISPATCH NOTICE: ${fallbackReason}`;
    banner.classList.remove("hidden");
  }

  const flightInstance = instantiateFlight(selectedTemplate);
  state.activeFlight = flightInstance;
  saveState();

  renderActiveFlight(flightInstance);
  fetchLiveMetars(flightInstance.orig, flightInstance.dest, flightInstance.altn);
  resetDebriefForm(flightInstance.durationMin);
}

export function requestDeadheadTeleport(targetIcao) {
  if (!targetIcao || !DB.AIRPORTS[targetIcao]) return;
  if (targetIcao === state.currentLocation) {
    showToast(`Ti trovi già a ${targetIcao}.`, "info");
    return;
  }

  const { distanceNm, cost } = calculateDeadheadCost(state.currentLocation, targetIcao);
  if (state.balance < cost) {
    showToast(
      `Saldo insufficiente (€ ${state.balance.toLocaleString("it-IT")}) per Deadhead ${state.currentLocation} → ${targetIcao} (€ ${cost}, ${distanceNm} NM). Vola una tratta per guadagnare fondi!`,
      "error"
    );
    return;
  }

  const origApt = DB.AIRPORTS[state.currentLocation] || { icao: state.currentLocation, city: state.currentLocation };
  const destApt = DB.AIRPORTS[targetIcao] || { icao: targetIcao, city: targetIcao };

  pendingDeadheadTarget = {
    from: state.currentLocation,
    to: targetIcao,
    distanceNm,
    cost
  };

  document.getElementById("dh-orig-icao").textContent = origApt.icao;
  document.getElementById("dh-orig-city").textContent = origApt.city || origApt.name;
  document.getElementById("dh-dest-icao").textContent = destApt.icao;
  document.getElementById("dh-dest-city").textContent = destApt.city || destApt.name;
  document.getElementById("dh-distance").textContent = `${distanceNm} NM`;
  document.getElementById("dh-bal-before").textContent = `€ ${state.balance.toLocaleString("it-IT")}`;
  document.getElementById("dh-cost").textContent = `-€ ${cost.toLocaleString("it-IT")}`;
  document.getElementById("dh-bal-after").textContent = `€ ${(state.balance - cost).toLocaleString("it-IT")}`;

  document.getElementById("deadhead-modal").classList.remove("hidden");
}

export function closeDeadheadModal() {
  pendingDeadheadTarget = null;
  document.getElementById("deadhead-modal").classList.add("hidden");
  const select = document.getElementById("select-change-location");
  if (select) select.value = "";
}

export function confirmDeadheadTeleport() {
  if (!pendingDeadheadTarget) return;
  const { from, to, distanceNm, cost } = pendingDeadheadTarget;
  closeDeadheadModal();

  if (state.balance < cost) {
    showToast("Saldo insufficiente per completare il trasferimento.", "error");
    return;
  }

  recordDeadheadTransfer(from, to, distanceNm, cost);

  const select = document.getElementById("select-change-location");
  if (select) {
    select.classList.add("hidden");
    select.value = "";
  }

  populateLocationOverrideSelector();
  populateDestFilter();
  populateManualRouteSelector();
  generateNewFlight();
  renderLocationCard();
  renderTelemetry();

  showToast(
    `Biglietto Deadhead ${from} → ${to} (${distanceNm} NM) acquistato: -€ ${cost}.`,
    "info"
  );
}

export function selectScheduleSlot(slotStr) {
  if (!state.activeFlight) return;
  state.scheduleMode = "REAL";
  document.getElementById("select-schedule-mode").value = "REAL";

  const times = computeRealScheduledTimes(
    state.activeFlight.schedTimes,
    state.activeFlight.durationMin,
    slotStr
  );
  Object.assign(state.activeFlight, times);
  saveState();
  renderActiveFlight(state.activeFlight);
  showToast(`Orario schedulato impostato alle ${slotStr} locali (${times.etdUtcStr}).`, "info");
}

export function switchToImmediateDeparture() {
  if (!state.activeFlight) return;
  state.scheduleMode = "NOW";
  document.getElementById("select-schedule-mode").value = "NOW";

  const times = computeImmediateTimes(state.activeFlight.durationMin);
  Object.assign(state.activeFlight, times);
  saveState();
  renderActiveFlight(state.activeFlight);
  showToast(`ETD impostato su partenza immediata: ${times.etdUtcStr} (+35 min).`, "info");
}

export function applySceneryBadge(el, isCustom) {
  if (isCustom) {
    el.textContent = "[CUSTOM SCENERY]";
    el.className =
      "px-1.5 py-0.5 text-[9px] font-mono rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30";
  } else {
    el.textContent = "[DEFAULT SCENERY]";
    el.className =
      "px-1.5 py-0.5 text-[9px] font-mono rounded bg-slate-800 text-slate-400 border border-slate-700";
  }
}

export function renderLocationCard() {
  const apt = DB.AIRPORTS[state.currentLocation] || {
    icao: state.currentLocation,
    name: state.currentLocation,
    customScenery: false,
    sceneryDev: ""
  };

  document.getElementById("stat-location-icao").textContent = apt.icao;
  document.getElementById("stat-location-name").textContent = `${apt.name}${
    apt.sceneryDev ? ` (${apt.sceneryDev})` : ""
  }`;
  applySceneryBadge(document.getElementById("stat-location-badge"), apt.customScenery);

  const resetHubBtn = document.getElementById("btn-reset-hub");
  if (resetHubBtn) {
    if (state.currentLocation === "LIBD") {
      resetHubBtn.textContent = "Hub LIBD";
      resetHubBtn.disabled = true;
      resetHubBtn.className = "text-[10px] font-mono text-slate-600 cursor-default";
    } else {
      const { cost } = calculateDeadheadCost(state.currentLocation, "LIBD");
      resetHubBtn.textContent = `Deadhead LIBD (-€ ${cost})`;
      resetHubBtn.disabled = false;
      resetHubBtn.className = "text-[10px] font-mono text-amber-400 hover:text-amber-300 underline underline-offset-2";
    }
  }
}

export function renderPreFlightChecklist(checklist = DEFAULT_CHECKLIST) {
  const labels = {
    simbrief: "1. SimBrief OFP",
    activesky: "2. Active Sky Wx",
    beyondatc: "3. BeyondATC",
    gees: "4. Gees Landing"
  };

  document.querySelectorAll("#preflight-checklist .pf-toggle").forEach((btn) => {
    const key = btn.getAttribute("data-check");
    const checked = Boolean(checklist[key]);
    btn.textContent = checked ? `✓ ${labels[key]}` : labels[key];
    btn.className = checked
      ? "pf-toggle px-2 py-1 rounded border text-[10px] font-mono font-semibold transition bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
      : "pf-toggle px-2 py-1 rounded border text-[10px] font-mono transition bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500";
  });
}

function renderScheduledSlotsBar(flight) {
  const barEl = document.getElementById("disp-sched-slots-bar");
  const slotsContainer = document.getElementById("disp-sched-slots");
  if (!barEl || !slotsContainer) return;

  const slots = Array.isArray(flight.schedTimes) ? flight.schedTimes : [];
  if (slots.length === 0) {
    barEl.classList.add("hidden");
    return;
  }

  barEl.classList.remove("hidden");
  slotsContainer.innerHTML = slots
    .map((slot) => {
      const isSelected = flight.scheduleMode === "REAL" && flight.selectedSlot === slot;
      return `
        <button type="button" data-slot="${slot}"
          class="sched-slot-btn px-2 py-0.5 rounded border text-[10px] font-mono transition ${
            isSelected
              ? "bg-amber-500/20 border-amber-500/50 text-amber-300 font-bold"
              : "bg-slate-900 border-slate-700 text-slate-400 hover:border-cyan-500/50 hover:text-cyan-300"
          }">
          ${slot}
        </button>
      `;
    })
    .join("");
}

export function renderActiveFlight(flight) {
  renderLocationCard();

  const origApt = DB.AIRPORTS[flight.orig] || {
    icao: flight.orig,
    name: flight.orig,
    city: flight.orig,
    customScenery: false,
    elev: 0,
    rwyMaxM: 3000
  };
  const destApt = DB.AIRPORTS[flight.dest] || {
    icao: flight.dest,
    name: flight.dest,
    city: flight.dest,
    customScenery: false,
    elev: 0,
    rwyMaxM: 3000
  };
  const altnApt = DB.AIRPORTS[flight.altn] || { name: flight.altn };
  const fleet = DB.FLEET[flight.fleetId] || {
    id: flight.fleetId,
    simbriefIcao: flight.fleetId,
    name: flight.fleetId,
    addon: "MSFS Add-on"
  };

  const typeBadge = document.getElementById("disp-type-badge");
  if (flight.type === "CARGO") {
    typeBadge.textContent = "CARGO OPS";
    typeBadge.className =
      "px-2 py-0.5 text-[10px] font-mono font-bold uppercase rounded bg-amber-500/20 text-amber-300 border border-amber-500/40";
  } else if (flight.type === "GA") {
    typeBadge.textContent = "GA / EXECUTIVE";
    typeBadge.className =
      "px-2 py-0.5 text-[10px] font-mono font-bold uppercase rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40";
  } else {
    typeBadge.textContent = "PAX FLIGHT";
    typeBadge.className =
      "px-2 py-0.5 text-[10px] font-mono font-bold uppercase rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40";
  }

  document.getElementById("disp-airline").textContent = flight.airline;
  document.getElementById("disp-fltnum").textContent = `${flight.airlineIcao}${flight.fltNum}`;
  document.getElementById("disp-callsign").textContent = flight.callsign;

  document.getElementById("disp-aircraft-name").textContent = `${fleet.name} (${fleet.simbriefIcao})`;
  document.getElementById("disp-aircraft-addon").textContent = fleet.addon;
  document.getElementById("disp-livery").textContent = flight.livery;

  renderPreFlightChecklist(flight.checklist || DEFAULT_CHECKLIST);

  document.getElementById("disp-orig-icao").textContent = origApt.icao;
  document.getElementById("disp-orig-name").textContent = `${origApt.city} — ${origApt.name}`;
  document.getElementById("disp-orig-meta").textContent = `Elev: ${origApt.elev} ft • RWY: ${origApt.rwyMaxM} m`;
  document.getElementById("link-charts-orig").href = `https://chartfox.org/${origApt.icao}`;
  applySceneryBadge(document.getElementById("disp-orig-badge"), origApt.customScenery);

  document.getElementById("disp-dest-icao").textContent = destApt.icao;
  document.getElementById("disp-dest-name").textContent = `${destApt.city} — ${destApt.name}`;
  document.getElementById("disp-dest-meta").textContent = `Elev: ${destApt.elev} ft • RWY: ${destApt.rwyMaxM} m`;
  document.getElementById("link-charts-dest").href = `https://chartfox.org/${destApt.icao}`;
  applySceneryBadge(document.getElementById("disp-dest-badge"), destApt.customScenery);

  document.getElementById("disp-altn-icao").textContent = flight.altn;
  document.getElementById("disp-altn-name").textContent = altnApt.city || altnApt.name;
  document.getElementById("link-charts-altn").href = `https://chartfox.org/${flight.altn}`;

  const durH = pad2(Math.floor(flight.durationMin / 60));
  const durM = pad2(flight.durationMin % 60);
  document.getElementById("disp-duration").textContent = `EET ${durH}h ${durM}m`;

  const gcDistEl = document.getElementById("disp-gc-dist");
  if (gcDistEl) {
    const distNm = calculateDistanceNm(flight.orig, flight.dest);
    const hdg = pad2(calculateInitialBearing(flight.orig, flight.dest)).padStart(3, "0");
    gcDistEl.textContent = `GCD: ${distNm} NM • HDG ${hdg}°`;
  }

  const etdLabelEl = document.getElementById("disp-etd-label");
  if (etdLabelEl) {
    etdLabelEl.textContent = flight.scheduleMode === "REAL" ? "ETD (Reale)" : "ETD (+35m)";
  }
  document.getElementById("disp-etd-utc").textContent = flight.etdUtcStr;
  document.getElementById("disp-etd-local").textContent = `Locale: ${flight.etdLocalStr}`;
  document.getElementById("disp-eta-utc").textContent = flight.etaUtcStr;
  const etaLocalEl = document.getElementById("disp-eta-local");
  if (etaLocalEl) {
    etaLocalEl.textContent = flight.etaLocalStr ? `Locale: ${flight.etaLocalStr}` : "Sync Active Sky";
  }

  renderScheduledSlotsBar(flight);

  const tonnes = (flight.cargoKg / 1000).toFixed(1);
  const payloadLabelEl = document.getElementById("disp-payload-label");
  if (flight.type === "CARGO") {
    if (payloadLabelEl) payloadLabelEl.textContent = "Passeggeri / Cargo";
    document.getElementById("disp-pax").textContent = "CARGO ONLY";
    document.getElementById("disp-payload").textContent = `Payload: ${tonnes} t (${flight.cargoKg} kg)`;
  } else if (flight.type === "GA") {
    if (payloadLabelEl) payloadLabelEl.textContent = "Occupanti / Bagagli";
    document.getElementById("disp-pax").textContent = `${flight.pax} PAX`;
    document.getElementById("disp-payload").textContent = `Bagagli: ${flight.cargoKg} kg`;
  } else {
    if (payloadLabelEl) payloadLabelEl.textContent = "Passeggeri / Cargo";
    document.getElementById("disp-pax").textContent = `${flight.pax} PAX`;
    document.getElementById("disp-payload").textContent = `Bagagli/Cargo: ${tonnes} t (${flight.cargoKg} kg)`;
  }

  document.getElementById("disp-ci").textContent =
    flight.type === "GA" ? (flight.subCategory || "GA OPS").replace("_", " ") : `CI ${flight.ci}`;
  document.getElementById("disp-reg").textContent = flight.reg ? `Reg: ${flight.reg}` : `ICAO: ${fleet.simbriefIcao}`;

  const melBox = document.getElementById("disp-mel-box");
  if (flight.mel) {
    melBox.classList.remove("hidden");
    document.getElementById("disp-mel-title").textContent = flight.mel.title;
    document.getElementById("disp-mel-bonus").textContent = `(+${flight.mel.xpBonus} XP Bonus)`;
    document.getElementById("disp-mel-desc").textContent = flight.mel.desc;
  } else {
    melBox.classList.add("hidden");
  }

  document.getElementById("disp-ops-note").textContent = flight.opsNote;

  renderSimBriefOfpPanel(flight.ofp || null);
  document.getElementById("btn-simbrief").href = buildSimBriefUrl(flight);

  document.getElementById("debrief-route-label").textContent =
    `Tratta attiva: ${flight.orig} → ${flight.dest} (${flight.airlineIcao}${flight.fltNum})`;

  updateMapView();
}