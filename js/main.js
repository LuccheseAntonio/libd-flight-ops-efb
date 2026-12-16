import { LBS_TO_KG, DEFAULT_CHECKLIST, showToast } from "./config.js";
import {
  state,
  setDB,
  saveState,
  recalculateCareerTotals,
  exportBackupJson,
  importBackupJson
} from "./state.js";
import { startClocks, updateClocks } from "./schedule.js";
import { importSimBriefOfp } from "./simbrief.js";
import {
  fetchLiveMetars,
  renderMetarModeButtons,
  rerenderCachedMetars
} from "./metar.js";
import {
  populateLocationOverrideSelector,
  populateFleetFilter,
  populateDestFilter,
  populateManualRouteSelector,
  generateNewFlight,
  requestDeadheadTeleport,
  closeDeadheadModal,
  confirmDeadheadTeleport,
  selectScheduleSlot,
  switchToImmediateDeparture,
  renderLocationCard,
  renderPreFlightChecklist,
  renderActiveFlight
} from "./dispatch.js";
import {
  updateDebriefPreview,
  handleDebriefSubmit,
  renderTelemetry,
  renderPerformanceStats,
  renderLogbook,
  renderDeadheadLog,
  deleteDeadheadEntry,
  openEditLogModal,
  closeEditLogModal,
  handleEditLogSubmit,
  deleteLogEntry
} from "./career.js";
import {
  initMap,
  setMapMode,
  toggleMapHeight,
  updateMapView
} from "./map.js";

function switchBottomTab(tabName) {
  const btnFlights = document.getElementById("tab-btn-flights");
  const btnDeadhead = document.getElementById("tab-btn-deadhead");
  const panelFlights = document.getElementById("panel-logbook-flights");
  const panelDeadhead = document.getElementById("panel-logbook-deadhead");

  const activeClass =
    "px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-xs font-mono font-bold text-cyan-300 transition flex items-center gap-2";
  const inactiveClass =
    "px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-mono text-slate-400 hover:text-slate-200 transition flex items-center gap-2";

  if (tabName === "DEADHEAD") {
    btnFlights.className = inactiveClass;
    btnDeadhead.className = activeClass;
    panelFlights.classList.add("hidden");
    panelDeadhead.classList.remove("hidden");
  } else {
    btnFlights.className = activeClass;
    btnDeadhead.className = inactiveClass;
    panelFlights.classList.remove("hidden");
    panelDeadhead.classList.add("hidden");
  }
}

function refreshAllUiAfterStateRestore() {
  recalculateCareerTotals();
  document.getElementById("input-simbrief-user").value = state.simbriefUser || "";
  document.getElementById("select-realism").value = state.melEnabled ? "MEL" : "STD";
  document.getElementById("select-schedule-mode").value = state.scheduleMode || "REAL";

  renderMetarModeButtons();
  populateLocationOverrideSelector();
  populateDestFilter();
  populateManualRouteSelector();
  renderLocationCard();
  renderTelemetry();
  renderPerformanceStats();
  renderLogbook();
  renderDeadheadLog();
  updateClocks();

  if (state.activeFlight && state.activeFlight.orig === state.currentLocation) {
    renderActiveFlight(state.activeFlight);
    fetchLiveMetars(
      state.activeFlight.orig,
      state.activeFlight.dest,
      state.activeFlight.altn
    );
  } else {
    generateNewFlight();
  }
  updateMapView();
}

document.addEventListener("DOMContentLoaded", () => {
  if (!window.FLIGHT_OPS_DATA) {
    showToast("Errore critico: database routes.js non caricato.", "error");
    return;
  }

  setDB(window.FLIGHT_OPS_DATA);
  recalculateCareerTotals();

  // Ripristina preferenze UI
  document.getElementById("input-simbrief-user").value = state.simbriefUser || "";
  document.getElementById("select-realism").value = state.melEnabled ? "MEL" : "STD";
  document.getElementById("select-schedule-mode").value = state.scheduleMode || "REAL";

  renderMetarModeButtons();
  populateLocationOverrideSelector();
  populateFleetFilter();
  populateDestFilter();
  populateManualRouteSelector();

  // Inizializza mappa Leaflet
  initMap({
    onDispatchToDest: (destIcao) => {
      const destSelect = document.getElementById("select-dest");
      if (destSelect) destSelect.value = destIcao;
      generateNewFlight();
      showToast(`Piano di volo generato verso ${destIcao}.`, "info");
    },
    onDeadheadTo: (targetIcao) => {
      requestDeadheadTeleport(targetIcao);
    }
  });

  startClocks();
  renderTelemetry();
  renderPerformanceStats();
  renderLogbook();
  renderDeadheadLog();

  if (state.activeFlight && state.activeFlight.orig === state.currentLocation) {
    renderActiveFlight(state.activeFlight);
    fetchLiveMetars(
      state.activeFlight.orig,
      state.activeFlight.dest,
      state.activeFlight.altn
    );
  } else {
    generateNewFlight();
  }

  // --- Backup & Restore ---
  document.getElementById("btn-export-json").addEventListener("click", exportBackupJson);
  document.getElementById("input-import-json").addEventListener("change", (e) => {
    importBackupJson(e, refreshAllUiAfterStateRestore);
  });

  // --- Deadhead / Posizionamento ---
  document.getElementById("btn-change-location").addEventListener("click", () => {
    const sel = document.getElementById("select-change-location");
    sel.classList.toggle("hidden");
  });

  document.getElementById("select-change-location").addEventListener("change", (e) => {
    const targetIcao = e.target.value;
    if (targetIcao) {
      requestDeadheadTeleport(targetIcao);
    }
  });

  document.getElementById("btn-reset-hub").addEventListener("click", () => {
    requestDeadheadTeleport("LIBD");
  });

  document.getElementById("btn-close-dh-modal").addEventListener("click", closeDeadheadModal);
  document.getElementById("btn-cancel-dh-modal").addEventListener("click", closeDeadheadModal);
  document.getElementById("btn-confirm-dh-modal").addEventListener("click", confirmDeadheadTeleport);

  // --- Dispatch & Filtri ---
  document.getElementById("btn-generate-flight").addEventListener("click", () => {
    generateNewFlight();
  });

  document.getElementById("select-mode").addEventListener("change", () => generateNewFlight());
  document.getElementById("select-dest").addEventListener("change", () => generateNewFlight());
  document.getElementById("select-fleet").addEventListener("change", () => generateNewFlight());

  document.getElementById("select-schedule-mode").addEventListener("change", (e) => {
    state.scheduleMode = e.target.value;
    saveState();
    updateClocks();
    generateNewFlight();
  });

  document.getElementById("select-manual-route").addEventListener("change", (e) => {
    const routeId = e.target.value;
    if (routeId) {
      generateNewFlight(routeId);
    }
  });

  document.getElementById("select-realism").addEventListener("change", (e) => {
    state.melEnabled = e.target.value === "MEL";
    saveState();
    showToast(
      state.melEnabled ? "Modalità MEL attivata (28% probabilità imprevisti)." : "Modalità Standard attiva.",
      "info"
    );
  });

  // --- Pre-Flight Checklist ---
  document.getElementById("preflight-checklist").addEventListener("click", (e) => {
    const btn = e.target.closest(".pf-toggle");
    if (!btn || !state.activeFlight) return;
    const key = btn.getAttribute("data-check");
    if (!state.activeFlight.checklist) {
      state.activeFlight.checklist = { ...DEFAULT_CHECKLIST };
    }
    state.activeFlight.checklist[key] = !state.activeFlight.checklist[key];
    saveState();
    renderPreFlightChecklist(state.activeFlight.checklist);
  });

  // --- METAR Controls ---
  document.getElementById("btn-metar-raw").addEventListener("click", () => {
    state.metarDecoded = false;
    saveState();
    renderMetarModeButtons();
    rerenderCachedMetars();
  });

  document.getElementById("btn-metar-decoded").addEventListener("click", () => {
    state.metarDecoded = true;
    saveState();
    renderMetarModeButtons();
    rerenderCachedMetars();
  });

  document.getElementById("btn-refresh-metar").addEventListener("click", () => {
    if (!state.activeFlight) return;
    fetchLiveMetars(
      state.activeFlight.orig,
      state.activeFlight.dest,
      state.activeFlight.altn
    );
    showToast("Aggiornamento METAR in corso...", "info");
  });

  // --- Schedule Slots & ETD ---
  document.getElementById("btn-resync-etd").addEventListener("click", switchToImmediateDeparture);

  document.getElementById("disp-sched-slots").addEventListener("click", (e) => {
    const slotBtn = e.target.closest(".sched-slot-btn");
    if (!slotBtn) return;
    selectScheduleSlot(slotBtn.getAttribute("data-slot"));
  });

  // --- SimBrief OFP ---
  document.getElementById("btn-import-simbrief").addEventListener("click", () => {
    importSimBriefOfp(renderPreFlightChecklist);
  });

  document.getElementById("btn-copy-route").addEventListener("click", async () => {
    const routeStr = state.activeFlight?.ofp?.route;
    if (!routeStr) return;
    try {
      await navigator.clipboard.writeText(routeStr);
      showToast("Rotta ATC copiata negli appunti!", "success");
    } catch (_) {
      showToast("Impossibile copiare negli appunti.", "error");
    }
  });

  // --- Controlli Mappa ---
  document.getElementById("map-mode-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".map-mode-btn");
    if (!btn) return;
    setMapMode(btn.getAttribute("data-map-mode"));
  });

  document.getElementById("btn-toggle-map-size").addEventListener("click", toggleMapHeight);

  // --- Convertitore LBS <-> KG ---
  const convLbs = document.getElementById("conv-lbs");
  const convKg = document.getElementById("conv-kg");

  convLbs.addEventListener("input", () => {
    const val = parseFloat(convLbs.value);
    convKg.value = Number.isFinite(val) && val >= 0 ? Math.round(val * LBS_TO_KG) : "";
  });

  convKg.addEventListener("input", () => {
    const val = parseFloat(convKg.value);
    convLbs.value = Number.isFinite(val) && val >= 0 ? Math.round(val / LBS_TO_KG) : "";
  });

  document.getElementById("btn-apply-conv-fuel").addEventListener("click", () => {
    const kgVal = parseFloat(convKg.value);
    if (!Number.isFinite(kgVal) || kgVal < 0) {
      showToast("Inserisci prima un peso valido nel convertitore.", "error");
      return;
    }
    document.getElementById("input-fuel-rem").value = Math.round(kgVal);
    updateDebriefPreview();
    showToast(`Carburante residuo impostato a ${Math.round(kgVal)} kg.`, "info");
  });

  document.getElementById("btn-clear-conv").addEventListener("click", () => {
    convLbs.value = "";
    convKg.value = "";
  });

  // --- Debriefing Post-Volo ---
  ["input-landing-rate", "input-fuel-rem", "input-actual-min"].forEach((id) => {
    document.getElementById(id).addEventListener("input", updateDebriefPreview);
  });
  ["select-punctuality", "select-sop"].forEach((id) => {
    document.getElementById(id).addEventListener("change", updateDebriefPreview);
  });

  document.getElementById("debrief-form").addEventListener("submit", (e) => {
    handleDebriefSubmit(e, () => {
      populateLocationOverrideSelector();
      populateDestFilter();
      populateManualRouteSelector();
      generateNewFlight();
      updateMapView();
    });
  });

  // --- Tab Logbook / Deadhead ---
  document.getElementById("tab-btn-flights").addEventListener("click", () => switchBottomTab("FLIGHTS"));
  document.getElementById("tab-btn-deadhead").addEventListener("click", () => switchBottomTab("DEADHEAD"));

  // --- Logbook Modifica / Elimina ---
  document.getElementById("logbook-tbody").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-action");
    const id = btn.getAttribute("data-id");
    if (action === "edit") openEditLogModal(id);
    if (action === "delete") deleteLogEntry(id);
  });

  // --- Deadhead Storno / Elimina ---
  document.getElementById("deadhead-tbody").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action='delete-dh']");
    if (!btn) return;
    deleteDeadheadEntry(btn.getAttribute("data-id"));
  });

  document.getElementById("edit-log-form").addEventListener("submit", handleEditLogSubmit);
  document.getElementById("btn-close-edit-modal").addEventListener("click", closeEditLogModal);
  document.getElementById("btn-cancel-edit-modal").addEventListener("click", closeEditLogModal);
});