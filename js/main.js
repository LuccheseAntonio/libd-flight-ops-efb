import { LBS_TO_KG, DEFAULT_CHECKLIST, showToast } from "./config.js";
import {
  state,
  setDB,
  saveState,
  exportBackupJson,
  importBackupJson
} from "./state.js";
import {
  startClocks,
  updateClocks,
  computeRealScheduledTimes,
  computeImmediateTimes
} from "./schedule.js";
import {
  renderMetarModeButtons,
  rerenderCachedMetars,
  fetchLiveMetars
} from "./metar.js";
import { importSimBriefOfp } from "./simbrief.js";
import {
  resetDebriefForm,
  updateDebriefPreview,
  handleDebriefSubmit,
  renderTelemetry,
  renderPerformanceStats,
  renderLogbook,
  openEditLogModal,
  closeEditLogModal,
  handleEditLogSubmit,
  deleteLogEntry
} from "./career.js";
import {
  populateLocationOverrideSelector,
  populateFleetFilter,
  populateDestFilter,
  populateManualRouteSelector,
  generateNewFlight,
  changeCurrentLocation,
  selectScheduleSlot,
  switchToImmediateDeparture,
  renderPreFlightChecklist,
  renderActiveFlight
} from "./dispatch.js";

document.addEventListener("DOMContentLoaded", () => {
  if (!window.FLIGHT_OPS_DATA) {
    alert(
      "ERRORE CRITICO: File 'routes.js' non trovato o non caricato.\nAssicurati che 'index.html', 'routes.js' e la cartella 'js/' siano nella stessa directory."
    );
    return;
  }

  const db = window.FLIGHT_OPS_DATA;
  setDB(db);

  syncControlsFromState();
  renderMetarModeButtons();
  populateLocationOverrideSelector();
  populateFleetFilter();
  populateDestFilter();
  bindEvents();
  startClocks();

  if (
    state.activeFlight &&
    state.activeFlight.orig === state.currentLocation &&
    db.AIRPORTS[state.activeFlight.dest]
  ) {
    if (!state.activeFlight.checklist) {
      state.activeFlight.checklist = { ...DEFAULT_CHECKLIST };
    }
    if (!Array.isArray(state.activeFlight.schedTimes)) {
      const tpl = db.ROUTES.find((r) => r.id === state.activeFlight.routeId);
      state.activeFlight.schedTimes = tpl?.schedTimes ? [...tpl.schedTimes] : [];
    }
    renderActiveFlight(state.activeFlight);
    fetchLiveMetars(state.activeFlight.orig, state.activeFlight.dest, state.activeFlight.altn);
  } else {
    generateNewFlight();
  }

  populateManualRouteSelector();
  renderTelemetry();
  renderPerformanceStats();
  renderLogbook();
  resetDebriefForm(state.activeFlight?.durationMin || 65);
});

function syncControlsFromState() {
  const sbInput = document.getElementById("input-simbrief-user");
  if (sbInput && state.simbriefUser) {
    sbInput.value = state.simbriefUser;
  }

  const realismSelect = document.getElementById("select-realism");
  if (realismSelect) {
    realismSelect.value = state.melEnabled ? "MEL" : "STD";
  }

  const schedSelect = document.getElementById("select-schedule-mode");
  if (schedSelect) {
    schedSelect.value = state.scheduleMode === "NOW" ? "NOW" : "REAL";
  }
}

function bindEvents() {
  document.getElementById("btn-generate-flight").addEventListener("click", () => {
    document.getElementById("select-manual-route").value = "";
    generateNewFlight();
  });

  document.getElementById("select-mode").addEventListener("change", () => {
    document.getElementById("select-manual-route").value = "";
    generateNewFlight();
  });

  document.getElementById("select-dest").addEventListener("change", () => {
    document.getElementById("select-manual-route").value = "";
    generateNewFlight();
  });

  document.getElementById("select-fleet").addEventListener("change", () => {
    document.getElementById("select-manual-route").value = "";
    generateNewFlight();
  });

  document.getElementById("select-schedule-mode").addEventListener("change", (e) => {
    state.scheduleMode = e.target.value === "NOW" ? "NOW" : "REAL";
    saveState();
    updateClocks();

    if (state.activeFlight) {
      const times =
        state.scheduleMode === "REAL" && state.activeFlight.schedTimes?.length > 0
          ? computeRealScheduledTimes(state.activeFlight.schedTimes, state.activeFlight.durationMin)
          : computeImmediateTimes(state.activeFlight.durationMin);
      Object.assign(state.activeFlight, times);
      saveState();
      renderActiveFlight(state.activeFlight);
    }

    showToast(
      state.scheduleMode === "REAL"
        ? "Modalità Orario Reale attivata (prossimo volo schedulato)."
        : "Modalità Partenza Immediata attivata (+35 min da ora).",
      "info"
    );
  });

  document.getElementById("select-realism").addEventListener("change", (e) => {
    state.melEnabled = e.target.value === "MEL";
    saveState();
    showToast(
      state.melEnabled
        ? "Modalità Imprevisti MEL attivata sui prossimi dispatch."
        : "Modalità Standard attivata.",
      "info"
    );
  });

  document.getElementById("select-manual-route").addEventListener("change", (e) => {
    if (e.target.value) {
      generateNewFlight(e.target.value);
    }
  });

  document.getElementById("disp-sched-slots").addEventListener("click", (e) => {
    const btn = e.target.closest(".sched-slot-btn");
    if (!btn) return;
    const slot = btn.getAttribute("data-slot");
    if (slot) selectScheduleSlot(slot);
  });

  document.getElementById("btn-change-location").addEventListener("click", () => {
    const sel = document.getElementById("select-change-location");
    sel.classList.toggle("hidden");
    if (!sel.classList.contains("hidden")) {
      sel.value = "";
      sel.focus();
    }
  });

  document.getElementById("select-change-location").addEventListener("change", (e) => {
    const chosen = e.target.value;
    e.target.classList.add("hidden");
    if (!chosen || chosen === state.currentLocation) return;
    changeCurrentLocation(chosen, `Posizione pilota aggiornata manualmente a ${chosen}.`);
  });

  document.getElementById("btn-reset-hub").addEventListener("click", () => {
    if (state.currentLocation === "LIBD") {
      showToast("Sei già posizionato presso l'hub principale LIBD.", "info");
      return;
    }
    const ok = confirm(
      `Vuoi eseguire un riposizionamento istantaneo (Deadhead senza volare) da ${state.currentLocation} a LIBD?\n\nNota: per VOLARE davvero la tratta ${state.currentLocation} → LIBD, premi Annulla e seleziona LIBD nel filtro Destinazione.`
    );
    if (!ok) return;

    changeCurrentLocation("LIBD", "Deadhead completato: posizione reimpostata a Bari-Palese (LIBD).");
  });

  document.getElementById("preflight-checklist").addEventListener("click", (e) => {
    const btn = e.target.closest(".pf-toggle");
    if (!btn || !state.activeFlight) return;
    const key = btn.getAttribute("data-check");
    if (!state.activeFlight.checklist) state.activeFlight.checklist = { ...DEFAULT_CHECKLIST };
    state.activeFlight.checklist[key] = !state.activeFlight.checklist[key];
    saveState();
    renderPreFlightChecklist(state.activeFlight.checklist);
  });

  document.getElementById("btn-resync-etd").addEventListener("click", switchToImmediateDeparture);

  document.getElementById("btn-metar-raw").addEventListener("click", () => {
    if (!state.metarDecoded) return;
    state.metarDecoded = false;
    saveState();
    renderMetarModeButtons();
    rerenderCachedMetars();
  });

  document.getElementById("btn-metar-decoded").addEventListener("click", () => {
    if (state.metarDecoded) return;
    state.metarDecoded = true;
    saveState();
    renderMetarModeButtons();
    rerenderCachedMetars();
  });

  document.getElementById("btn-refresh-metar").addEventListener("click", () => {
    if (!state.activeFlight) return;
    fetchLiveMetars(state.activeFlight.orig, state.activeFlight.dest, state.activeFlight.altn);
    showToast("Aggiornamento METAR in corso...", "info");
  });

  document.getElementById("btn-import-simbrief").addEventListener("click", () => {
    importSimBriefOfp((checklist) => renderPreFlightChecklist(checklist));
  });

  document.getElementById("input-simbrief-user").addEventListener("change", (e) => {
    state.simbriefUser = e.target.value.trim();
    saveState();
  });

  document.getElementById("btn-copy-route").addEventListener("click", () => {
    const routeText = document.getElementById("ofp-atc-route").textContent;
    if (!routeText || routeText === "---") return;
    navigator.clipboard.writeText(routeText).then(() => {
      showToast("Rotta ATC copiata negli appunti!", "success");
    });
  });

  const convLbsEl = document.getElementById("conv-lbs");
  const convKgEl = document.getElementById("conv-kg");

  convLbsEl.addEventListener("input", () => {
    const raw = convLbsEl.value.trim();
    if (raw === "") {
      convKgEl.value = "";
      return;
    }
    const val = Number(raw);
    if (!Number.isNaN(val) && val >= 0) {
      convKgEl.value = Math.round(val * LBS_TO_KG);
    }
  });

  convKgEl.addEventListener("input", () => {
    const raw = convKgEl.value.trim();
    if (raw === "") {
      convLbsEl.value = "";
      return;
    }
    const val = Number(raw);
    if (!Number.isNaN(val) && val >= 0) {
      convLbsEl.value = Math.round(val / LBS_TO_KG);
    }
  });

  document.getElementById("btn-apply-conv-fuel").addEventListener("click", () => {
    const kgVal = Number(convKgEl.value);
    if (convKgEl.value.trim() === "" || Number.isNaN(kgVal) || kgVal < 0) {
      showToast("Inserisci prima un valore in LBS o KG nel convertitore.", "error");
      convLbsEl.focus();
      return;
    }
    const roundedKg = Math.round(kgVal);
    document.getElementById("input-fuel-rem").value = roundedKg;
    updateDebriefPreview();
    showToast(`Carburante residuo impostato a ${roundedKg.toLocaleString("it-IT")} kg.`, "info");
  });

  document.getElementById("btn-clear-conv").addEventListener("click", () => {
    convLbsEl.value = "";
    convKgEl.value = "";
  });

  ["input-landing-rate", "input-fuel-rem", "input-actual-min", "select-punctuality", "select-sop"].forEach(
    (id) => {
      document.getElementById(id).addEventListener("input", updateDebriefPreview);
      document.getElementById(id).addEventListener("change", updateDebriefPreview);
    }
  );

  document.getElementById("debrief-form").addEventListener("submit", (e) => {
    handleDebriefSubmit(e, () => {
      populateDestFilter();
      populateManualRouteSelector();
      generateNewFlight();
    });
  });

  document.getElementById("logbook-tbody").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-action");
    const id = btn.getAttribute("data-id");
    if (action === "edit") openEditLogModal(id);
    if (action === "delete") deleteLogEntry(id);
  });

  document.getElementById("btn-close-edit-modal").addEventListener("click", closeEditLogModal);
  document.getElementById("btn-cancel-edit-modal").addEventListener("click", closeEditLogModal);
  document.getElementById("edit-log-form").addEventListener("submit", handleEditLogSubmit);

  document.getElementById("btn-export-json").addEventListener("click", exportBackupJson);
  document.getElementById("input-import-json").addEventListener("change", (e) => {
    importBackupJson(e, () => {
      syncControlsFromState();
      renderMetarModeButtons();
      populateDestFilter();
      populateManualRouteSelector();

      if (state.activeFlight && state.activeFlight.orig === state.currentLocation) {
        if (!state.activeFlight.checklist) {
          state.activeFlight.checklist = { ...DEFAULT_CHECKLIST };
        }
        renderActiveFlight(state.activeFlight);
        fetchLiveMetars(state.activeFlight.orig, state.activeFlight.dest, state.activeFlight.altn);
      } else {
        generateNewFlight();
      }

      renderTelemetry();
      renderPerformanceStats();
      renderLogbook();
      resetDebriefForm(state.activeFlight?.durationMin || 65);
    });
  });
}