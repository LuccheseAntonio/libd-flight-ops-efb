import {
  STORAGE_KEY,
  INITIAL_BALANCE,
  DEFAULT_STATE,
  AIRPORT_COORDS,
  RANKS,
  showToast
} from "./config.js";

export let state = loadState();
export let DB = null;

export function setDB(database) {
  DB = database;
  if (DB && DB.AIRPORTS) {
    Object.values(DB.AIRPORTS).forEach((apt) => {
      const coords = AIRPORT_COORDS[apt.icao];
      if (coords) {
        apt.lat = coords.lat;
        apt.lon = coords.lon;
      }
    });
  }
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      logbook: Array.isArray(parsed.logbook) ? parsed.logbook : [],
      deadheadHistory: Array.isArray(parsed.deadheadHistory) ? parsed.deadheadHistory : []
    };
  } catch (err) {
    console.error("Errore lettura localStorage:", err);
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error("Errore salvataggio localStorage:", err);
    showToast("Errore nel salvataggio automatico in localStorage.", "error");
  }
}

export function getTotalDeadheadSpent() {
  if (!Array.isArray(state.deadheadHistory)) return 0;
  return state.deadheadHistory.reduce((sum, item) => sum + (Number(item.cost) || 0), 0);
}

export function recalculateCareerTotals() {
  let totalMin = 0;
  let totalXp = 0;
  let totalPay = 0;

  state.logbook.forEach((entry) => {
    totalMin += Number(entry.actualMin) || 0;
    totalXp += Number(entry.xpEarned) || 0;
    totalPay += Number(entry.payEarned) || 0;
  });

  const totalDeadheadCost = getTotalDeadheadSpent();

  state.totalMinutes = totalMin;
  state.xp = Math.max(0, totalXp);
  state.balance = INITIAL_BALANCE + totalPay - totalDeadheadCost;
}

export function recordDeadheadTransfer(fromIcao, toIcao, distanceNm, cost) {
  if (!Array.isArray(state.deadheadHistory)) {
    state.deadheadHistory = [];
  }
  state.deadheadHistory.unshift({
    id: `DH_${Date.now()}`,
    dateUtc: new Date().toISOString().slice(0, 16).replace("T", " ") + "Z",
    from: fromIcao,
    to: toIcao,
    distanceNm,
    cost
  });
  state.currentLocation = toIcao;
  recalculateCareerTotals();
  saveState();
}

export function getCurrentRank(xp) {
  let currentIdx = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (xp >= RANKS[i].minXp) currentIdx = i;
  }
  return {
    current: RANKS[currentIdx],
    next: RANKS[currentIdx + 1] || null
  };
}

export function exportBackupJson() {
  const payload = {
    app: "LIBD Flight Ops & Career Dispatch",
    version: "3.5",
    exportedAtUTC: new Date().toISOString(),
    data: state
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `LIBD_FlightOps_Backup_${dateStr}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast("Backup JSON esportato con successo.", "success");
}

export function importBackupJson(event, onImported) {
  const file = event.target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      const importedData = parsed.data ? parsed.data : parsed;

      if (!importedData.currentLocation || typeof importedData.xp !== "number") {
        throw new Error("Struttura JSON non valida.");
      }

      Object.assign(state, {
        ...structuredClone(DEFAULT_STATE),
        ...importedData,
        logbook: Array.isArray(importedData.logbook) ? importedData.logbook : [],
        deadheadHistory: Array.isArray(importedData.deadheadHistory) ? importedData.deadheadHistory : []
      });

      recalculateCareerTotals();
      saveState();
      if (typeof onImported === "function") {
        onImported();
      }
      showToast("Carriera ripristinata dal backup JSON!", "success");
    } catch (err) {
      showToast("File JSON non valido o corrotto.", "error");
    } finally {
      event.target.value = "";
    }
  };
  reader.readAsText(file);
}