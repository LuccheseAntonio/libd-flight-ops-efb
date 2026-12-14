import {
  STORAGE_KEY,
  INITIAL_BALANCE,
  DEFAULT_STATE,
  RANKS,
  showToast
} from "./config.js";

export let state = loadState();
export let DB = null;

export function setDB(database) {
  DB = database;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      logbook: Array.isArray(parsed.logbook) ? parsed.logbook : []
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

export function recalculateCareerTotals() {
  let totalMin = 0;
  let totalXp = 0;
  let totalPay = 0;

  state.logbook.forEach((entry) => {
    totalMin += Number(entry.actualMin) || 0;
    totalXp += Number(entry.xpEarned) || 0;
    totalPay += Number(entry.payEarned) || 0;
  });

  state.totalMinutes = totalMin;
  state.xp = Math.max(0, totalXp);
  state.balance = INITIAL_BALANCE + totalPay;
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
    version: "3.4",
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
        logbook: Array.isArray(importedData.logbook) ? importedData.logbook : []
      });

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