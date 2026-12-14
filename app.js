/**
 * LIBD Flight Ops & Career Dispatch - Core Application Logic (v3.4)
 * - Motore Orari Schedulati Reali (schedTimes) + Selettore rapido fasce orarie & modalità +35m
 * - Sync OFP SimBrief (Block Fuel, Riserva, FL, Piste, Rotta ATC, Orario UTC schedulato)
 * - METAR Live + Parser Vento/Raffiche + Toggle RAW / Leggibile in Italiano
 * - Checklist Pre-Flight interattiva (SimBrief, Active Sky, BeyondATC, Gees)
 * - Modalità Realismo MEL / Imprevisti Operativi
 * - Filtro Destinazione + Protezione Deadhead & Cambio Posizione ICAO rapido
 * - Convertitore bidirezionale LBS <-> KG con inserimento rapido in FOB Residuo
 * - Analytics Carriera & Modifica/Eliminazione Logbook
 */

(function () {
  "use strict";

  const STORAGE_KEY = "libd_flight_ops_career_v1";
  const INITIAL_BALANCE = 2500;
  const LBS_TO_KG = 0.45359237;
  const KT_TO_KMH = 1.852;

  const RANKS = [
    { title: "Second Officer", minXp: 0, payMultiplier: 1.0 },
    { title: "First Officer", minXp: 1000, payMultiplier: 1.15 },
    { title: "Senior First Officer", minXp: 2500, payMultiplier: 1.3 },
    { title: "Captain", minXp: 5000, payMultiplier: 1.5 },
    { title: "Senior Line Captain", minXp: 9000, payMultiplier: 1.75 },
    { title: "Chief Training Captain", minXp: 15000, payMultiplier: 2.0 }
  ];

  const MEL_SCENARIOS = [
    {
      title: "MEL 49-10: APU INOP",
      desc: "APU inoperativa: richiedere GPU al gate per avviamento motore 1 ed eseguire procedura di Cross-Bleed Engine Start dopo il pushback.",
      xpBonus: 60
    },
    {
      title: "MEL 32-42: AUTOBRAKE LOW INOP",
      desc: "Sistema Autobrake LOW disattivato: selezionare Autobrake MED all'atterraggio e monitorare la temperatura freni in rullaggio.",
      xpBonus: 40
    },
    {
      title: "OPS-RWY: PISTA BAGNATA / CONTAMINATA",
      desc: "Azione frenante ridotta segnalata a destinazione: applicare margine +15% sulla Landing Distance e imbarcare +400 kg di extra fuel.",
      xpBonus: 50
    },
    {
      title: "MEL 21-51: PACK 1 INOP (MAX FL310)",
      desc: "Operazioni a singolo pack di condizionamento: quota massima di crociera limitata a FL310 (impostare FL310 o inferiore su SimBrief).",
      xpBonus: 60
    },
    {
      title: "ATC-CFMU: SLOT CTOT RISTRETTO",
      desc: "Finestra di decollo rigorosa (-5/+10 min rispetto all'ETD): completare il pre-flight senza ritardi per non perdere lo slot.",
      xpBonus: 50
    },
    {
      title: "MEL 34-12: WEATHER RADAR INOP",
      desc: "Radar meteo di bordo inoperativo: verificare attentamente il meteo lungo la rotta su Active Sky prima della partenza.",
      xpBonus: 40
    }
  ];

  const GA_MEL_SCENARIOS = [
    {
      title: "GA-NAV: DME / ADF INOP",
      desc: "Apparato DME/ADF fuori servizio: navigazione consentita solo tramite GPS/RNAV o radiali VOR incrociate.",
      xpBonus: 40
    },
    {
      title: "GA-WX: VENTO AL TRAVERSO / TURBOLENZA IN VALLE",
      desc: "Raffiche al traverso segnalate a destinazione: verificare la componente massima di crosswind del velivolo prima della discesa.",
      xpBonus: 50
    },
    {
      title: "GA-OPS: PISTA CORTA / BAGNATA",
      desc: "Superficie pista umida: calcolare con precisione la distanza di arresto e impostare correttamente flap e velocità di avvicinamento (Vref).",
      xpBonus: 50
    }
  ];

  const DEFAULT_CHECKLIST = {
    simbrief: false,
    activesky: false,
    beyondatc: false,
    gees: false
  };

  const DEFAULT_STATE = {
    currentLocation: "LIBD",
    simbriefUser: "",
    melEnabled: false,
    metarDecoded: false,
    scheduleMode: "REAL", // "REAL" | "NOW"
    xp: 0,
    totalMinutes: 0,
    balance: INITIAL_BALANCE,
    logbook: [],
    activeFlight: null
  };

  let state = loadState();
  let DB = null;
  let lastMetarCache = { orig: "", dest: "", altn: "", map: {} };

  // =========================================================================
  // 1. INIZIALIZZAZIONE
  // =========================================================================
  document.addEventListener("DOMContentLoaded", () => {
    if (!window.FLIGHT_OPS_DATA) {
      alert(
        "ERRORE CRITICO: File 'routes.js' non trovato o non caricato.\nAssicurati che 'index.html', 'routes.js' e 'app.js' siano nella stessa cartella."
      );
      return;
    }

    DB = window.FLIGHT_OPS_DATA;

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

    renderMetarModeButtons();
    populateLocationOverrideSelector();
    populateFleetFilter();
    populateDestFilter();
    bindEvents();
    startClocks();

    if (
      state.activeFlight &&
      state.activeFlight.orig === state.currentLocation &&
      DB.AIRPORTS[state.activeFlight.dest]
    ) {
      if (!state.activeFlight.checklist) {
        state.activeFlight.checklist = { ...DEFAULT_CHECKLIST };
      }
      if (!Array.isArray(state.activeFlight.schedTimes)) {
        const tpl = DB.ROUTES.find((r) => r.id === state.activeFlight.routeId);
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

  // =========================================================================
  // 2. PERSISTENZA & RICALCOLO STATISTICHE CARRIERA
  // =========================================================================
  function loadState() {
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

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error("Errore salvataggio localStorage:", err);
      showToast("Errore nel salvataggio automatico in localStorage.", "error");
    }
  }

  function recalculateCareerTotals() {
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

  function exportBackupJson() {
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

  function importBackupJson(event) {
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

        state = {
          ...structuredClone(DEFAULT_STATE),
          ...importedData,
          logbook: Array.isArray(importedData.logbook) ? importedData.logbook : []
        };

        if (state.simbriefUser) {
          document.getElementById("input-simbrief-user").value = state.simbriefUser;
        }
        document.getElementById("select-realism").value = state.melEnabled ? "MEL" : "STD";
        document.getElementById("select-schedule-mode").value = state.scheduleMode === "NOW" ? "NOW" : "REAL";
        renderMetarModeButtons();

        saveState();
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
        showToast("Carriera ripristinata dal backup JSON!", "success");
      } catch (err) {
        showToast("File JSON non valido o corrotto.", "error");
      } finally {
        event.target.value = "";
      }
    };
    reader.readAsText(file);
  }

  // =========================================================================
  // 3. OROLOGI LIVE (LOCALE + UTC) & CALCOLO ORARI REALI SCHEDULATI
  // =========================================================================
  function startClocks() {
    updateClocks();
    setInterval(updateClocks, 1000);
  }

  function updateClocks() {
    const now = new Date();

    const localStr = now.toLocaleTimeString("it-IT", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    document.getElementById("clock-local").textContent = localStr;

    const utcH = pad2(now.getUTCHours());
    const utcM = pad2(now.getUTCMinutes());
    const utcS = pad2(now.getUTCSeconds());
    document.getElementById("clock-utc").textContent = `${utcH}:${utcM}:${utcS} Z`;

    const indicatorEl = document.getElementById("auto-mode-indicator");
    if (state.scheduleMode === "REAL") {
      const nextDeparture = findNextDepartingFlightInfo(state.currentLocation, now);
      if (nextDeparture) {
        const dayTag = nextDeparture.isNextDay ? " (Domani)" : "";
        indicatorEl.textContent = `Prossimo reale: ${nextDeparture.code} → ${nextDeparture.dest} alle ${nextDeparture.slot}${dayTag}`;
        indicatorEl.className =
          "text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded";
      } else {
        indicatorEl.textContent = "Operativo Reale: attivo";
        indicatorEl.className =
          "text-[11px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-2 py-0.5 rounded";
      }
    } else {
      const autoMode = getAutoFlightType(now);
      indicatorEl.textContent =
        autoMode === "PAX"
          ? "Partenza Immediata (+35m): Auto → PAX"
          : "Partenza Immediata (+35m): Auto → CARGO";
      indicatorEl.className =
        "text-[11px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded";
    }
  }

  function getAutoFlightType(dateObj = new Date()) {
    const h = dateObj.getHours();
    return h >= 6 && h < 21 ? "PAX" : "CARGO";
  }

  /**
   * Calcola l'ETD reale schedulato a partire dall'array di orari locali ["06:25", "11:10", ...]
   * Se forcedSlot è specificato (es. click su pillola orario), usa quello slot.
   * Altrimenti seleziona il prossimo volo in partenza oggi (con 10 min di tolleranza),
   * oppure il primo volo utile di domani mattina (+1g).
   */
  function computeRealScheduledTimes(schedTimes, durationMin, forcedSlot = null) {
    const cleanSlots = Array.isArray(schedTimes)
      ? [...schedTimes].filter((s) => /^\d{2}:\d{2}$/.test(s)).sort()
      : [];

    if (cleanSlots.length === 0) {
      return computeImmediateTimes(durationMin);
    }

    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();

    let chosenSlot = forcedSlot && cleanSlots.includes(forcedSlot) ? forcedSlot : null;
    let etdDate = null;
    let isNextDay = false;

    if (chosenSlot) {
      const [hh, mm] = chosenSlot.split(":").map(Number);
      const candidateToday = new Date(y, m, d, hh, mm, 0, 0);
      if (candidateToday.getTime() < now.getTime() - 10 * 60 * 1000) {
        etdDate = new Date(y, m, d + 1, hh, mm, 0, 0);
        isNextDay = true;
      } else {
        etdDate = candidateToday;
      }
    } else {
      for (const slot of cleanSlots) {
        const [hh, mm] = slot.split(":").map(Number);
        const candidate = new Date(y, m, d, hh, mm, 0, 0);
        if (candidate.getTime() >= now.getTime() - 10 * 60 * 1000) {
          chosenSlot = slot;
          etdDate = candidate;
          isNextDay = false;
          break;
        }
      }

      if (!etdDate) {
        chosenSlot = cleanSlots[0];
        const [hh, mm] = chosenSlot.split(":").map(Number);
        etdDate = new Date(y, m, d + 1, hh, mm, 0, 0);
        isNextDay = true;
      }
    }

    const etaDate = new Date(etdDate.getTime() + durationMin * 60 * 1000);
    const diffMinutes = Math.round((etdDate.getTime() - now.getTime()) / 60000);

    return {
      scheduleMode: "REAL",
      selectedSlot: chosenSlot,
      isNextDay,
      minutesUntilDep: diffMinutes,
      etdUtcStr: `${pad2(etdDate.getUTCHours())}:${pad2(etdDate.getUTCMinutes())} Z`,
      etaUtcStr: `${pad2(etaDate.getUTCHours())}:${pad2(etaDate.getUTCMinutes())} Z`,
      etdLocalStr: `${pad2(etdDate.getHours())}:${pad2(etdDate.getMinutes())}${isNextDay ? " (+1g)" : ""}`,
      etaLocalStr: `${pad2(etaDate.getHours())}:${pad2(etaDate.getMinutes())}`,
      deph: pad2(etdDate.getUTCHours()),
      depm: pad2(etdDate.getUTCMinutes())
    };
  }

  function computeImmediateTimes(durationMin) {
    const now = new Date();
    const minAheadMs = now.getTime() + 35 * 60 * 1000;
    const fiveMinMs = 5 * 60 * 1000;
    const etdDate = new Date(Math.ceil(minAheadMs / fiveMinMs) * fiveMinMs);
    const etaDate = new Date(etdDate.getTime() + durationMin * 60 * 1000);

    return {
      scheduleMode: "NOW",
      selectedSlot: null,
      isNextDay: false,
      minutesUntilDep: 35,
      etdUtcStr: `${pad2(etdDate.getUTCHours())}:${pad2(etdDate.getUTCMinutes())} Z`,
      etaUtcStr: `${pad2(etaDate.getUTCHours())}:${pad2(etaDate.getUTCMinutes())} Z`,
      etdLocalStr: `${pad2(etdDate.getHours())}:${pad2(etdDate.getMinutes())}`,
      etaLocalStr: `${pad2(etaDate.getHours())}:${pad2(etaDate.getMinutes())}`,
      deph: pad2(etdDate.getUTCHours()),
      depm: pad2(etdDate.getUTCMinutes())
    };
  }

  function findNextDepartingFlightInfo(origIcao, now = new Date()) {
    if (!DB || !DB.ROUTES) return null;
    const routes = DB.ROUTES.filter((r) => r.orig === origIcao && Array.isArray(r.schedTimes) && r.schedTimes.length > 0);
    if (routes.length === 0) return null;

    let best = null;
    routes.forEach((r) => {
      const t = computeRealScheduledTimes(r.schedTimes, r.durationMin);
      if (!best || t.minutesUntilDep < best.minutesUntilDep) {
        best = {
          code: `${r.airlineIcao}${r.fltNum}`,
          dest: r.dest,
          slot: t.selectedSlot,
          isNextDay: t.isNextDay,
          minutesUntilDep: t.minutesUntilDep
        };
      }
    });
    return best;
  }

  function selectScheduleSlot(slotStr) {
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

  function switchToImmediateDeparture() {
    if (!state.activeFlight) return;
    state.scheduleMode = "NOW";
    document.getElementById("select-schedule-mode").value = "NOW";

    const times = computeImmediateTimes(state.activeFlight.durationMin);
    Object.assign(state.activeFlight, times);
    saveState();
    renderActiveFlight(state.activeFlight);
    showToast(`ETD impostato su partenza immediata: ${times.etdUtcStr} (+35 min).`, "info");
  }

  // =========================================================================
  // 4. GENERAZIONE ROTTE, FILTRI, MEL & SIMBRIEF
  // =========================================================================
  function populateLocationOverrideSelector() {
    const select = document.getElementById("select-change-location");
    if (!select) return;

    const airports = Object.values(DB.AIRPORTS).sort((a, b) => {
      if (a.icao === "LIBD") return -1;
      if (b.icao === "LIBD") return 1;
      return a.icao.localeCompare(b.icao);
    });

    select.innerHTML = `<option value="">-- Seleziona nuovo aeroporto attuale --</option>`;
    airports.forEach((apt) => {
      const opt = document.createElement("option");
      opt.value = apt.icao;
      opt.textContent = `${apt.icao} — ${apt.city} (${apt.customScenery ? "Custom" : "Default"})`;
      select.appendChild(opt);
    });
  }

  function changeCurrentLocation(newIcao, toastMsg) {
    if (!DB.AIRPORTS[newIcao]) return;
    state.currentLocation = newIcao;
    saveState();
    populateDestFilter();
    populateManualRouteSelector();
    generateNewFlight();
    renderTelemetry();
    if (toastMsg) {
      showToast(toastMsg, "info");
    }
  }

  function populateFleetFilter() {
    const select = document.getElementById("select-fleet");
    select.innerHTML = `<option value="ALL">Tutta la Flotta</option>`;
    Object.values(DB.FLEET).forEach((aircraft) => {
      const opt = document.createElement("option");
      opt.value = aircraft.id;
      opt.textContent = `${aircraft.id} — ${aircraft.addon} (${aircraft.role})`;
      select.appendChild(opt);
    });
  }

  function populateDestFilter() {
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

  function populateManualRouteSelector() {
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

  function generateNewFlight(forcedRouteId = null) {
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

      // Se l'utente ha scelto un aereo specifico in flotta con mode=AUTO, deduciamo il suo ruolo (PAX/CARGO/GA)
      const inferredMode =
        modeSelection === "AUTO" && fleetSelection !== "ALL" && DB.FLEET[fleetSelection]
          ? DB.FLEET[fleetSelection].role
          : modeSelection;

      // In AUTO puro: se siamo in un aeroporto solo GA (es. LSZA, LSZS, LFMD) usa GA, altrimenti resta su voli commerciali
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

  function buildSimBriefUrl(flight) {
    const fleet = DB.FLEET[flight.fleetId] || { simbriefIcao: "B738" };
    const steh = pad2(Math.floor(flight.durationMin / 60));
    const stem = pad2(flight.durationMin % 60);
    const cargoTonnes = (flight.cargoKg / 1000).toFixed(1);
    const cleanCallsign =
      flight.type === "GA"
        ? flight.callsign.replace(/[^A-Z0-9]/gi, "")
        : `${flight.airlineIcao}${flight.fltNum}`;

    const params = new URLSearchParams({
      airline: flight.airlineIcao,
      fltnum: flight.fltNum,
      orig: flight.orig,
      dest: flight.dest,
      altn: flight.altn,
      type: fleet.simbriefIcao,
      deph: flight.deph,
      depm: flight.depm,
      steh,
      stem,
      pax: String(flight.pax),
      cargo: cargoTonnes,
      civalue: String(flight.ci),
      callsign: cleanCallsign,
      units: "KGS"
    });

    if (flight.reg) {
      params.set("reg", flight.reg);
    }

    return `https://dispatch.simbrief.com/options/custom?${params.toString()}`;
  }

  async function importSimBriefOfp() {
    const inputEl = document.getElementById("input-simbrief-user");
    const rawUser = inputEl.value.trim();

    if (!rawUser) {
      showToast("Inserisci prima il tuo Username o Pilot ID SimBrief.", "error");
      inputEl.focus();
      return;
    }

    state.simbriefUser = rawUser;
    saveState();

    const btn = document.getElementById("btn-import-simbrief");
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Caricamento...";

    try {
      const isNumericId = /^\d+$/.test(rawUser);
      const queryParam = isNumericId
        ? `userid=${encodeURIComponent(rawUser)}`
        : `username=${encodeURIComponent(rawUser)}`;

      const res = await fetch(`https://www.simbrief.com/api/xml.fetcher.php?${queryParam}&json=1`);
      if (!res.ok) throw new Error("Risposta HTTP non valida da SimBrief.");

      const data = await res.json();
      if (data.fetch?.status !== "Success") {
        throw new Error(data.fetch?.status || "Impossibile recuperare l'OFP da SimBrief.");
      }

      const ofpOrig = data.origin?.icao_code || "";
      const ofpDest = data.destination?.icao_code || "";

      const parsedOfp = {
        orig: ofpOrig,
        dest: ofpDest,
        origRwy: data.origin?.plan_rwy || "--",
        destRwy: data.destination?.plan_rwy || "--",
        route: data.general?.route || "DCT",
        cruiseFl: data.general?.initial_altitude
          ? `FL${Math.round(Number(data.general.initial_altitude) / 100)}`
          : "FL---",
        airac: data.general?.airac || "----",
        blockFuelKg: Math.round(Number(data.fuel?.plan_ramp) || 0),
        reserveFuelKg: Math.round(Number(data.fuel?.reserve) || 0)
      };

      state.activeFlight.ofp = parsedOfp;
      if (!state.activeFlight.checklist) state.activeFlight.checklist = { ...DEFAULT_CHECKLIST };
      state.activeFlight.checklist.simbrief = true;

      saveState();
      renderSimBriefOfpPanel(parsedOfp);
      renderPreFlightChecklist(state.activeFlight.checklist);

      if (ofpOrig !== state.activeFlight.orig || ofpDest !== state.activeFlight.dest) {
        showToast(
          `OFP importato (${ofpOrig}→${ofpDest}), ma la tratta attiva qui è ${state.activeFlight.orig}→${state.activeFlight.dest}!`,
          "error"
        );
      } else {
        showToast(`OFP SimBrief ${ofpOrig}→${ofpDest} sincronizzato!`, "success");
      }
    } catch (err) {
      console.error("Errore SimBrief API:", err);
      showToast(`Errore SimBrief: ${err.message}`, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  function renderSimBriefOfpPanel(ofp) {
    const panel = document.getElementById("simbrief-ofp-panel");
    if (!ofp) {
      panel.classList.add("hidden");
      return;
    }

    panel.classList.remove("hidden");
    document.getElementById("ofp-airac").textContent = `AIRAC ${ofp.airac}`;
    document.getElementById("ofp-block-fuel").textContent = `${ofp.blockFuelKg.toLocaleString("it-IT")} kg`;
    document.getElementById("ofp-reserve-fuel").textContent = `${ofp.reserveFuelKg.toLocaleString("it-IT")} kg`;
    document.getElementById("ofp-cruise-fl").textContent = ofp.cruiseFl;
    document.getElementById("ofp-rwys").textContent = `RWY ${ofp.origRwy} → ${ofp.destRwy}`;
    document.getElementById("ofp-atc-route").textContent = ofp.route;
  }

  // =========================================================================
  // 5. METAR LIVE + PARSER VENTO + DECODIFICA IN ITALIANO LEGGIBILE
  // =========================================================================
  function renderMetarModeButtons() {
    const btnRaw = document.getElementById("btn-metar-raw");
    const btnDec = document.getElementById("btn-metar-decoded");
    if (!btnRaw || !btnDec) return;

    if (state.metarDecoded) {
      btnRaw.className = "px-2 py-0.5 rounded text-slate-400 hover:text-slate-200 transition";
      btnDec.className = "px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-semibold transition";
    } else {
      btnRaw.className = "px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-semibold transition";
      btnDec.className = "px-2 py-0.5 rounded text-slate-400 hover:text-slate-200 transition";
    }
  }

  function rerenderCachedMetars() {
    if (!lastMetarCache.orig) return;
    applyMetarRow("orig", lastMetarCache.orig, lastMetarCache.map[lastMetarCache.orig]);
    applyMetarRow("dest", lastMetarCache.dest, lastMetarCache.map[lastMetarCache.dest]);
    applyMetarRow("altn", lastMetarCache.altn, lastMetarCache.map[lastMetarCache.altn]);
  }

  async function fetchLiveMetars(orig, dest, altn) {
    const ids = [...new Set([orig, dest, altn].filter(Boolean))];
    ["orig", "dest", "altn"].forEach((slot, idx) => {
      const code = [orig, dest, altn][idx];
      const textEl = document.getElementById(`metar-${slot}-text`);
      textEl.className = "font-mono text-slate-300 break-all leading-snug";
      textEl.textContent = `Recupero METAR ${code}...`;
      document.getElementById(`metar-${slot}-wind`).classList.add("hidden");
    });

    const metarMap = {};

    try {
      const url = `https://aviationweather.gov/api/data/metar?ids=${ids.join(",")}&format=json`;
      const res = await fetch(url);
      if (!res.ok) throw new Error("AWC HTTP error");
      const json = await res.json();
      if (Array.isArray(json)) {
        json.forEach((m) => {
          if (m.icaoId && m.rawOb) {
            metarMap[m.icaoId.toUpperCase()] = {
              raw: m.rawOb,
              cat: m.fltCat || ""
            };
          }
        });
      }
    } catch (_) {
      try {
        const vatsimRes = await fetch(`https://metar.vatsim.net/metar.php?id=${ids.join(",")}`);
        if (vatsimRes.ok) {
          const text = await vatsimRes.text();
          text.split("\n").forEach((line) => {
            const clean = line.trim();
            if (clean.length >= 4) {
              const code = clean.slice(0, 4).toUpperCase();
              metarMap[code] = { raw: clean, cat: "" };
            }
          });
        }
      } catch (err2) {
        console.warn("METAR non raggiungibile:", err2);
      }
    }

    lastMetarCache = { orig, dest, altn, map: metarMap };
    rerenderCachedMetars();
  }

  function degToCardinalIt(deg) {
    const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
    const idx = Math.round(((deg % 360) / 22.5)) % 16;
    return dirs[idx];
  }

  function decodeWeatherTokenIt(token) {
    let t = token;
    let intensity = "";
    if (t.startsWith("-")) {
      intensity = "debole";
      t = t.slice(1);
    } else if (t.startsWith("+")) {
      intensity = "forte";
      t = t.slice(1);
    } else if (t.startsWith("VC")) {
      intensity = "nelle vicinanze";
      t = t.slice(2);
    }

    const descriptors = {
      MI: "bassa",
      BC: "a banchi",
      PR: "parziale",
      DR: "scaccianeve basso",
      BL: "scaccianeve alto",
      SH: "rovesci di",
      TS: "temporale",
      FZ: "congelantesi"
    };

    const phenomena = {
      RA: "pioggia",
      DZ: "pioviggine",
      SN: "neve",
      SG: "neve granulosa",
      GR: "grandine",
      GS: "grandine piccola",
      PL: "granuli di ghiaccio",
      IC: "cristalli di ghiaccio",
      UP: "precipitazione non identificata",
      BR: "foschia",
      FG: "nebbia",
      HZ: "caligine",
      FU: "fumo",
      SA: "sabbia",
      DU: "polvere",
      VA: "cenere vulcanica",
      SQ: "groppo di vento",
      PO: "mulinelli di polvere",
      FC: "tromba d'aria",
      SS: "tempesta di sabbia",
      DS: "tempesta di polvere"
    };

    let descText = "";
    if (t.length >= 2 && descriptors[t.slice(0, 2)]) {
      descText = descriptors[t.slice(0, 2)];
      t = t.slice(2);
    }

    const parts = [];
    while (t.length >= 2) {
      const code = t.slice(0, 2);
      if (phenomena[code]) {
        parts.push(phenomena[code]);
      }
      t = t.slice(2);
    }

    if (!descText && parts.length === 0) return null;

    let phrase = "";
    if (descText === "temporale") {
      phrase = parts.length > 0 ? `temporale con ${parts.join(" e ")}` : "temporale";
    } else if (descText === "rovesci di") {
      phrase = parts.length > 0 ? `rovesci di ${parts.join(" e ")}` : "rovesci";
    } else if (parts.length > 0 && descText) {
      phrase = `${parts.join(" e ")} ${descText}`;
    } else {
      phrase = parts.join(" e ") || descText;
    }

    if (intensity) {
      phrase += ` (${intensity})`;
    }

    return phrase.charAt(0).toUpperCase() + phrase.slice(1);
  }

  function decodeMetarToItalian(rawMetar, icao) {
    if (!rawMetar) return "";

    const mainBody = rawMetar.split(/\b(?:TEMPO|BECMG|NOSIG|RMK)\b/)[0];
    const sections = [];

    const windMatch = mainBody.match(/\b(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?KT\b/);
    if (windMatch) {
      const dirRaw = windMatch[1];
      const spdKt = Number(windMatch[2]);
      const gustKt = windMatch[3] ? Number(windMatch[3]) : 0;
      const spdKmh = Math.round(spdKt * KT_TO_KMH);

      if (spdKt === 0) {
        sections.push("Vento calmo");
      } else {
        const dirStr =
          dirRaw === "VRB"
            ? "direzione variabile"
            : `${dirRaw}° (${degToCardinalIt(Number(dirRaw))})`;
        let wStr = `Vento da ${dirStr} a ${spdKt} kt (${spdKmh} km/h)`;
        if (gustKt > 0) {
          wStr += `, raffiche fino a ${gustKt} kt (${Math.round(gustKt * KT_TO_KMH)} km/h)`;
        }
        const varMatch = mainBody.match(/\b(\d{3})V(\d{3})\b/);
        if (varMatch) {
          wStr += ` [oscilla ${varMatch[1]}°–${varMatch[2]}°]`;
        }
        sections.push(wStr);
      }
    }

    if (/\bCAVOK\b/.test(mainBody)) {
      sections.push("Cielo sereno e visibilità oltre 10 km (CAVOK)");
    } else {
      const visMatch = mainBody.match(/\b(?:VRB|\d{3})\d{2,3}(?:G\d{2,3})?KT(?:\s+\d{3}V\d{3})?\s+(\d{4})\b/);
      if (visMatch) {
        const visM = Number(visMatch[1]);
        if (visM >= 9999) {
          sections.push("Visibilità oltre 10 km");
        } else if (visM >= 1000) {
          sections.push(`Visibilità ${(visM / 1000).toFixed(1).replace(".", ",")} km`);
        } else {
          sections.push(`Visibilità ${visM} m`);
        }
      } else {
        const smMatch = mainBody.match(/\b(\d+(?:\/\d+)?|P6)SM\b/);
        if (smMatch) {
          sections.push(smMatch[1] === "P6" ? "Visibilità > 6 miglia" : `Visibilità ${smMatch[1]} miglia`);
        }
      }
    }

    const tokens = mainBody.trim().split(/\s+/);
    const wxPhrases = [];
    tokens.forEach((tok, idx) => {
      if (idx <= 1) return;
      if (/^(?:AUTO|COR|CAVOK|NOSIG|VRB\d+KT|\d{5}(?:G\d+)?KT|\d{3}V\d{3}|\d{4}|R\d{2}.*|(?:FEW|SCT|BKN|OVC|VV)\d{3}.*|SKC|CLR|NCD|NSC|M?\d{2}\/M?\d{2}|[QA]\d{4})$/.test(tok)) {
        return;
      }
      if (/^(?:\+|-|VC)?(?:MI|BC|PR|DR|BL|SH|TS|FZ)?(?:RA|DZ|SN|SG|GR|GS|PL|IC|UP|BR|FG|HZ|FU|SA|DU|VA|SQ|PO|FC|SS|DS)+$/.test(tok)) {
        const decoded = decodeWeatherTokenIt(tok);
        if (decoded) wxPhrases.push(decoded);
      }
    });
    if (wxPhrases.length > 0) {
      sections.push(`Meteo: ${wxPhrases.join(", ")}`);
    }

    const cloudLabels = {
      FEW: "Poche nubi",
      SCT: "Nubi sparse",
      BKN: "Molto nuvoloso",
      OVC: "Cielo coperto",
      VV: "Visibilità verticale"
    };
    const cloudMatches = [...mainBody.matchAll(/\b(FEW|SCT|BKN|OVC|VV)(\d{3})(CB|TCU)?\b/g)];
    if (cloudMatches.length > 0) {
      const cList = cloudMatches.map((m) => {
        const cover = cloudLabels[m[1]] || m[1];
        const altFt = Number(m[2]) * 100;
        const typeNote = m[3] === "CB" ? " (cumulonembi)" : m[3] === "TCU" ? " (cumuli torreggianti)" : "";
        return `${cover} a ${altFt.toLocaleString("it-IT")} ft${typeNote}`;
      });
      sections.push(cList.join(", "));
    } else if (/\b(?:SKC|CLR|NCD|NSC)\b/.test(mainBody)) {
      sections.push("Cielo sereno / nessuna nube significativa");
    }

    const tempMatch = mainBody.match(/\b(M?\d{2})\/(M?\d{2})\b/);
    if (tempMatch) {
      const parseTemp = (s) => (s.startsWith("M") ? `-${Number(s.slice(1))}` : `${Number(s)}`);
      sections.push(`Temp. ${parseTemp(tempMatch[1])}°C (rugiada ${parseTemp(tempMatch[2])}°C)`);
    }

    const qnhMatch = mainBody.match(/\bQ(\d{4})\b/);
    if (qnhMatch) {
      sections.push(`QNH ${Number(qnhMatch[1])} hPa`);
    } else {
      const altimMatch = mainBody.match(/\bA(\d{4})\b/);
      if (altimMatch) {
        const inHg = (Number(altimMatch[1]) / 100).toFixed(2);
        sections.push(`Altimetro ${inHg} inHg`);
      }
    }

    if (/\bNOSIG\b/.test(rawMetar)) {
      sections.push("Stabile nelle prossime 2 ore");
    } else if (/\bTEMPO\b/.test(rawMetar)) {
      sections.push("Variazioni temporanee previste");
    } else if (/\bBECMG\b/.test(rawMetar)) {
      sections.push("Condizioni in evoluzione");
    }

    const timeMatch = rawMetar.match(/\b\d{2}(\d{2})(\d{2})Z\b/);
    const timeSuffix = timeMatch ? ` (${icao} • agg. ${timeMatch[1]}:${timeMatch[2]} UTC)` : ` (${icao})`;

    return sections.length > 0 ? sections.join(" • ") + timeSuffix : rawMetar;
  }

  function parseMetarHazards(rawMetar) {
    if (!rawMetar) return null;

    const mainBody = rawMetar.split(/\b(?:TEMPO|BECMG|NOSIG|RMK)\b/)[0];
    let windText = "";
    let severity = "normal";

    const windMatch = mainBody.match(/\b(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?KT\b/);
    if (windMatch) {
      const dir = windMatch[1] === "VRB" ? "VRB" : `${windMatch[1]}°`;
      const spd = Number(windMatch[2]);
      const gust = windMatch[3] ? Number(windMatch[3]) : 0;

      windText = gust > 0 ? `💨 ${dir}/${spd}G${gust}KT` : `💨 ${dir}/${spd}KT`;

      if (gust >= 30 || spd >= 28) severity = "danger";
      else if (gust >= 20 || spd >= 18) severity = "warn";
    }

    const visMatch = mainBody.match(/\b(?:VRB|\d{3})\d{2,3}(?:G\d{2,3})?KT(?:\s+\d{3}V\d{3})?\s+(\d{4})\b/);
    if (visMatch && visMatch[1] !== "9999") {
      const visM = Number(visMatch[1]);
      if (visM < 1500) {
        severity = "danger";
        windText += ` • VIS ${visM}m`;
      } else if (visM < 5000) {
        if (severity === "normal") severity = "warn";
        windText += ` • VIS ${visM}m`;
      }
    }

    if (/\b(\+?TSRA|TS|FZRA|SN|FG)\b/.test(mainBody)) {
      severity = "danger";
      windText += " • WX ALERT";
    }

    return windText ? { text: windText, severity } : null;
  }

  function applyMetarRow(slot, icao, data) {
    const textEl = document.getElementById(`metar-${slot}-text`);
    const catEl = document.getElementById(`metar-${slot}-cat`);
    const windEl = document.getElementById(`metar-${slot}-wind`);

    if (!data || !data.raw) {
      textEl.className = "font-mono text-slate-400 break-all leading-snug";
      textEl.textContent = `${icao}: METAR non disponibile offline o stazione non attiva.`;
      catEl.textContent = slot.toUpperCase();
      catEl.className = "px-1.5 py-0.5 text-[9px] font-mono rounded bg-slate-800 text-slate-400 shrink-0";
      windEl.classList.add("hidden");
      return;
    }

    if (state.metarDecoded) {
      textEl.className =
        slot === "altn"
          ? "font-sans text-xs text-slate-300 leading-relaxed"
          : "font-sans text-xs text-slate-100 leading-relaxed";
      textEl.textContent = decodeMetarToItalian(data.raw, icao);
    } else {
      textEl.className =
        slot === "altn"
          ? "font-mono text-[11px] text-slate-400 break-all leading-snug"
          : "font-mono text-[11px] text-slate-300 break-all leading-snug";
      textEl.textContent = data.raw;
    }

    const cat = data.cat || slot.toUpperCase();
    catEl.textContent = data.cat ? `${slot.toUpperCase()} • ${data.cat}` : slot.toUpperCase();

    const catColors = {
      VFR: "px-1.5 py-0.5 text-[9px] font-mono rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shrink-0",
      MVFR: "px-1.5 py-0.5 text-[9px] font-mono rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 shrink-0",
      IFR: "px-1.5 py-0.5 text-[9px] font-mono rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0",
      LIFR: "px-1.5 py-0.5 text-[9px] font-mono rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 shrink-0"
    };
    catEl.className =
      catColors[cat] || "px-1.5 py-0.5 text-[9px] font-mono rounded bg-slate-800 text-slate-300 shrink-0";

    const hazard = parseMetarHazards(data.raw);
    if (hazard) {
      windEl.textContent = hazard.text;
      windEl.classList.remove("hidden");
      if (hazard.severity === "danger") {
        windEl.className =
          "px-1.5 py-0.5 text-[9px] font-mono font-bold rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 shrink-0";
      } else if (hazard.severity === "warn") {
        windEl.className =
          "px-1.5 py-0.5 text-[9px] font-mono font-semibold rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0";
      } else {
        windEl.className =
          "px-1.5 py-0.5 text-[9px] font-mono rounded bg-slate-800/90 text-slate-300 border border-slate-700 shrink-0";
      }
    } else {
      windEl.classList.add("hidden");
    }
  }

  // =========================================================================
  // 6. RENDERING INTERFACCIA DISPATCH, CHECKLIST & TELEMETRIA
  // =========================================================================
  function renderPreFlightChecklist(checklist = DEFAULT_CHECKLIST) {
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

  function renderActiveFlight(flight) {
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
  }

  function applySceneryBadge(el, isCustom) {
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

  function renderTelemetry() {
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

    const rankInfo = getCurrentRank(state.xp);
    document.getElementById("stat-rank-title").textContent = rankInfo.current.title;

    if (rankInfo.next) {
      const spanXp = rankInfo.next.minXp - rankInfo.current.minXp;
      const progressXp = state.xp - rankInfo.current.minXp;
      const pct = Math.min(100, Math.max(0, Math.round((progressXp / spanXp) * 100)));
      document.getElementById("stat-rank-xp").textContent = `${state.xp} / ${rankInfo.next.minXp} XP`;
      document.getElementById("stat-rank-bar").style.width = `${pct}%`;
    } else {
      document.getElementById("stat-rank-xp").textContent = `${state.xp} XP (MAX RANK)`;
      document.getElementById("stat-rank-bar").style.width = "100%";
    }

    const hours = (state.totalMinutes / 60).toFixed(1);
    document.getElementById("stat-hours").textContent = `${hours} h`;
    document.getElementById("stat-flights").textContent = `(${state.logbook.length} voli)`;
    document.getElementById("stat-balance").textContent = `€ ${state.balance.toLocaleString("it-IT")}`;

    const ranksListEl = document.getElementById("ranks-list");
    ranksListEl.innerHTML = RANKS.map((r) => {
      const isCurrent = r.title === rankInfo.current.title;
      const unlocked = state.xp >= r.minXp;
      return `
        <div class="flex items-center justify-between px-2.5 py-1.5 rounded ${
          isCurrent
            ? "bg-amber-500/15 border border-amber-500/40 text-amber-300 font-semibold"
            : unlocked
            ? "text-slate-300"
            : "text-slate-600"
        }">
          <span>${isCurrent ? "▶ " : ""}${r.title}</span>
          <span>${r.minXp.toLocaleString("it-IT")} XP (x${r.payMultiplier.toFixed(2)})</span>
        </div>
      `;
    }).join("");
  }

  function renderPerformanceStats() {
    const logs = state.logbook || [];
    const avgEl = document.getElementById("perf-avg-fpm");
    const bestEl = document.getElementById("perf-best-fpm");
    const saEl = document.getElementById("perf-sa-rate");
    const fleetEl = document.getElementById("perf-fav-fleet");
    const aptEl = document.getElementById("perf-airports-count");

    if (logs.length === 0) {
      avgEl.textContent = "-- fpm";
      bestEl.textContent = "-- fpm";
      saEl.textContent = "-- %";
      fleetEl.textContent = "---";
      aptEl.textContent = "0 ICAO";
      return;
    }

    let sumAbsFpm = 0;
    let bestFpm = Infinity;
    let bestDest = "";
    let saCount = 0;
    const fleetCounts = {};
    const visitedIcaos = new Set();

    logs.forEach((item) => {
      const absFpm = Math.abs(Number(item.landingFpm) || 0);
      sumAbsFpm += absFpm;
      if (absFpm < bestFpm) {
        bestFpm = absFpm;
        bestDest = item.dest;
      }
      if (item.grade === "S" || item.grade === "A") saCount++;
      fleetCounts[item.fleetId] = (fleetCounts[item.fleetId] || 0) + 1;
      if (item.orig) visitedIcaos.add(item.orig);
      if (item.dest) visitedIcaos.add(item.dest);
    });

    const avgFpm = Math.round(sumAbsFpm / logs.length);
    avgEl.textContent = `-${avgFpm} fpm`;
    avgEl.className =
      avgFpm <= 160
        ? "font-mono text-lg font-bold text-emerald-400 mt-0.5"
        : avgFpm <= 240
        ? "font-mono text-lg font-bold text-cyan-300 mt-0.5"
        : "font-mono text-lg font-bold text-amber-400 mt-0.5";

    bestEl.textContent = `-${bestFpm} fpm (${bestDest})`;
    saEl.textContent = `${Math.round((saCount / logs.length) * 100)}% (${saCount}/${logs.length})`;

    const topFleet = Object.entries(fleetCounts).sort((a, b) => b[1] - a[1])[0];
    fleetEl.textContent = topFleet ? `${topFleet[0]} (${topFleet[1]}x)` : "---";
    aptEl.textContent = `${visitedIcaos.size} ICAO`;
  }

  function getCurrentRank(xp) {
    let currentIdx = 0;
    for (let i = 0; i < RANKS.length; i++) {
      if (xp >= RANKS[i].minXp) currentIdx = i;
    }
    return {
      current: RANKS[currentIdx],
      next: RANKS[currentIdx + 1] || null
    };
  }

  // =========================================================================
  // 7. DEBRIEFING POST-VOLO, RESET FORM & LOGBOOK (EDIT / DELETE)
  // =========================================================================
  function resetDebriefForm(defaultMinutes = 65) {
    document.getElementById("input-landing-rate").value = "";
    document.getElementById("input-fuel-rem").value = "";
    document.getElementById("input-actual-min").value = defaultMinutes;
    document.getElementById("select-punctuality").value = "ONTIME";
    document.getElementById("select-sop").value = "CLEAN";

    const convLbs = document.getElementById("conv-lbs");
    const convKg = document.getElementById("conv-kg");
    if (convLbs) convLbs.value = "";
    if (convKg) convKg.value = "";

    updateDebriefPreview();
  }

  function calculateDebriefOutcome() {
    const flight = state.activeFlight;
    const rawFpmStr = document.getElementById("input-landing-rate").value.trim();
    const fuelRemStr = document.getElementById("input-fuel-rem").value.trim();

    if (!flight || rawFpmStr === "" || fuelRemStr === "") {
      return null;
    }

    const rawFpm = Number(rawFpmStr) || 0;
    const absFpm = Math.abs(rawFpm);
    const fuelRem = Math.max(0, Number(fuelRemStr) || 0);
    const actualMin = Math.max(
      15,
      Number(document.getElementById("input-actual-min").value) || flight.durationMin
    );
    const punctuality = document.getElementById("select-punctuality").value;
    const sop = document.getElementById("select-sop").value;

    let xp = Math.round(actualMin * 2.5);
    let scorePoints = 100;

    if (absFpm <= 100) {
      xp += 150;
      scorePoints += 15;
    } else if (absFpm <= 180) {
      xp += 100;
      scorePoints += 5;
    } else if (absFpm <= 260) {
      xp += 40;
      scorePoints -= 5;
    } else if (absFpm <= 400) {
      xp -= 100;
      scorePoints -= 25;
    } else {
      xp -= 300;
      scorePoints -= 50;
    }

    if (punctuality === "ONTIME") {
      xp += 75;
    } else if (punctuality === "MINOR_DELAY") {
      xp -= 40;
      scorePoints -= 12;
    } else {
      xp -= 120;
      scorePoints -= 25;
    }

    if (sop === "CLEAN") {
      xp += 100;
      if (flight.mel) {
        xp += Number(flight.mel.xpBonus) || 50;
      }
    } else if (sop === "MINOR_PENALTY") {
      xp -= 150;
      scorePoints -= 20;
    } else {
      xp -= 350;
      scorePoints -= 45;
    }

    let minReserveKg = 900;
    if (flight.type === "GA") {
      if (flight.subCategory === "PISTON") minReserveKg = 25;
      else if (flight.subCategory === "EXECUTIVE_JET") minReserveKg = 300;
      else minReserveKg = 80; // TURBOPROP / UTILITY
    }

    if (fuelRem < minReserveKg) {
      xp -= 100;
      scorePoints -= 20;
    }

    xp = Math.max(25, xp);

    let grade = "C";
    if (scorePoints >= 110 && absFpm <= 160 && sop === "CLEAN") grade = "S";
    else if (scorePoints >= 90) grade = "A";
    else if (scorePoints >= 70) grade = "B";
    else if (scorePoints >= 50) grade = "C";
    else grade = "D";

    const rankInfo = getCurrentRank(state.xp);
    const heavyBonus = flight.fleetId === "B77L" || flight.fleetId === "B77W" || flight.fleetId === "A359" || flight.fleetId === "A306" ? 1.35 : 1.0;
    const basePay = actualMin * 6.5 * heavyBonus * rankInfo.current.payMultiplier;
    const gradeFactor = grade === "S" ? 1.25 : grade === "A" ? 1.1 : grade === "B" ? 1.0 : 0.75;
    const pay = Math.round(basePay * gradeFactor);

    return { grade, xp, pay, absFpm, fuelRem, actualMin };
  }

  function updateDebriefPreview() {
    const res = calculateDebriefOutcome();
    const gradeEl = document.getElementById("preview-grade");
    const xpEl = document.getElementById("preview-xp");
    const payEl = document.getElementById("preview-pay");

    if (!res) {
      gradeEl.textContent = "--";
      gradeEl.className = "font-mono text-xl font-bold text-slate-500 mt-0.5";
      xpEl.textContent = "-- XP";
      xpEl.className = "font-mono text-base font-bold text-slate-500 mt-1";
      payEl.textContent = "€ --";
      payEl.className = "font-mono text-base font-bold text-slate-500 mt-1";
      return;
    }

    gradeEl.textContent = res.grade;
    const gradeColors = {
      S: "font-mono text-xl font-bold text-amber-400 mt-0.5",
      A: "font-mono text-xl font-bold text-emerald-400 mt-0.5",
      B: "font-mono text-xl font-bold text-cyan-400 mt-0.5",
      C: "font-mono text-xl font-bold text-orange-400 mt-0.5",
      D: "font-mono text-xl font-bold text-rose-400 mt-0.5"
    };
    gradeEl.className = gradeColors[res.grade] || gradeColors.B;

    xpEl.textContent = `+${res.xp} XP`;
    xpEl.className = "font-mono text-base font-bold text-cyan-400 mt-1";

    payEl.textContent = `€ ${res.pay.toLocaleString("it-IT")}`;
    payEl.className = "font-mono text-base font-bold text-amber-400 mt-1";
  }

  function handleDebriefSubmit(event) {
    event.preventDefault();
    const flight = state.activeFlight;
    if (!flight) return;

    const res = calculateDebriefOutcome();
    if (!res) {
      showToast("Inserisci Landing Rate (fpm) e Carburante Residuo (kg).", "error");
      return;
    }

    const oldRank = getCurrentRank(state.xp).current.title;

    const entry = {
      id: `LOG_${Date.now()}`,
      dateUtc: new Date().toISOString().slice(0, 16).replace("T", " ") + "Z",
      flightCode: `${flight.airlineIcao}${flight.fltNum}`,
      callsign: flight.callsign,
      orig: flight.orig,
      dest: flight.dest,
      fleetId: flight.fleetId,
      type: flight.type,
      actualMin: res.actualMin,
      landingFpm: -res.absFpm,
      fuelRem: res.fuelRem,
      grade: res.grade,
      xpEarned: res.xp,
      payEarned: res.pay
    };

    state.logbook.unshift(entry);
    recalculateCareerTotals();
    state.currentLocation = flight.dest;

    const newRank = getCurrentRank(state.xp).current.title;
    if (newRank !== oldRank) {
      showToast(`PROMOZIONE! Sei stato promosso al grado di ${newRank}!`, "success");
    } else {
      showToast(
        `Volo ${entry.flightCode} registrato (${entry.grade}) • Posizione aggiornata a ${flight.dest}.`,
        "success"
      );
    }

    populateDestFilter();
    populateManualRouteSelector();
    generateNewFlight();
    saveState();
    renderTelemetry();
    renderPerformanceStats();
    renderLogbook();
  }

  function renderLogbook() {
    const tbody = document.getElementById("logbook-tbody");
    const emptyEl = document.getElementById("logbook-empty");

    if (!state.logbook || state.logbook.length === 0) {
      tbody.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }

    emptyEl.classList.add("hidden");

    tbody.innerHTML = state.logbook
      .map((item) => {
        const fpmVal = Math.abs(item.landingFpm);
        const fpmColor =
          fpmVal <= 120
            ? "text-emerald-400"
            : fpmVal <= 220
            ? "text-cyan-300"
            : fpmVal <= 320
            ? "text-amber-400"
            : "text-rose-400";

        const gradeBadge =
          item.grade === "S"
            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
            : item.grade === "A"
            ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
            : item.grade === "B"
            ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
            : "bg-rose-500/20 text-rose-300 border-rose-500/40";

        const durH = pad2(Math.floor(item.actualMin / 60));
        const durM = pad2(item.actualMin % 60);
        const fuelDisplay =
          typeof item.fuelRem === "number" ? `${item.fuelRem.toLocaleString("it-IT")} kg` : "--";

        return `
          <tr class="hover:bg-slate-800/40 transition">
            <td class="py-2.5 px-4 text-slate-400 whitespace-nowrap">${item.dateUtc}</td>
            <td class="py-2.5 px-4 whitespace-nowrap">
              <div class="font-bold text-slate-100">${item.flightCode}</div>
              <div class="text-[10px] text-slate-500">${item.callsign}</div>
            </td>
            <td class="py-2.5 px-4 whitespace-nowrap">
              <span class="font-bold text-slate-200">${item.orig}</span>
              <span class="text-slate-500 mx-1">→</span>
              <span class="font-bold text-amber-400">${item.dest}</span>
            </td>
            <td class="py-2.5 px-4 text-slate-300 whitespace-nowrap">${item.fleetId}</td>
            <td class="py-2.5 px-4 text-slate-300 whitespace-nowrap">${durH}h ${durM}m</td>
            <td class="py-2.5 px-4 font-semibold ${fpmColor} whitespace-nowrap">${item.landingFpm} fpm</td>
            <td class="py-2.5 px-4 text-slate-400 whitespace-nowrap">${fuelDisplay}</td>
            <td class="py-2.5 px-4 whitespace-nowrap">
              <span class="px-2 py-0.5 text-[11px] font-bold rounded border ${gradeBadge}">${item.grade}</span>
            </td>
            <td class="py-2.5 px-4 text-right whitespace-nowrap">
              <div class="text-cyan-400 font-semibold">+${item.xpEarned} XP</div>
              <div class="text-[11px] text-emerald-400">+€ ${item.payEarned.toLocaleString("it-IT")}</div>
            </td>
            <td class="py-2.5 px-4 text-center whitespace-nowrap">
              <div class="inline-flex items-center gap-1.5">
                <button type="button" data-action="edit" data-id="${item.id}" title="Modifica volo"
                  class="px-2 py-1 rounded bg-slate-800 hover:bg-cyan-500/20 hover:text-cyan-300 border border-slate-700 text-slate-300 transition">
                  ✎
                </button>
                <button type="button" data-action="delete" data-id="${item.id}" title="Elimina volo"
                  class="px-2 py-1 rounded bg-slate-800 hover:bg-rose-500/20 hover:text-rose-300 border border-slate-700 text-slate-300 transition">
                  🗑
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function openEditLogModal(logId) {
    const entry = state.logbook.find((item) => item.id === logId);
    if (!entry) return;

    document.getElementById("edit-log-id").value = entry.id;
    document.getElementById("edit-modal-subtitle").textContent =
      `${entry.flightCode} (${entry.orig} → ${entry.dest}) • ${entry.dateUtc}`;
    document.getElementById("edit-landing-fpm").value = entry.landingFpm;
    document.getElementById("edit-fuel-rem").value = entry.fuelRem ?? 0;
    document.getElementById("edit-actual-min").value = entry.actualMin;
    document.getElementById("edit-grade").value = entry.grade;
    document.getElementById("edit-xp").value = entry.xpEarned;
    document.getElementById("edit-pay").value = entry.payEarned;

    document.getElementById("edit-log-modal").classList.remove("hidden");
  }

  function closeEditLogModal() {
    document.getElementById("edit-log-modal").classList.add("hidden");
  }

  function handleEditLogSubmit(event) {
    event.preventDefault();
    const id = document.getElementById("edit-log-id").value;
    const entry = state.logbook.find((item) => item.id === id);
    if (!entry) return;

    const rawFpm = Number(document.getElementById("edit-landing-fpm").value) || 0;
    entry.landingFpm = -Math.abs(rawFpm);
    entry.fuelRem = Math.max(0, Number(document.getElementById("edit-fuel-rem").value) || 0);
    entry.actualMin = Math.max(1, Number(document.getElementById("edit-actual-min").value) || entry.actualMin);
    entry.grade = document.getElementById("edit-grade").value;
    entry.xpEarned = Math.max(0, Number(document.getElementById("edit-xp").value) || 0);
    entry.payEarned = Math.max(0, Number(document.getElementById("edit-pay").value) || 0);

    recalculateCareerTotals();
    saveState();
    renderTelemetry();
    renderPerformanceStats();
    renderLogbook();
    closeEditLogModal();
    showToast(`Voce ${entry.flightCode} aggiornata e totali carriera ricalcolati.`, "success");
  }

  function deleteLogEntry(logId) {
    const idx = state.logbook.findIndex((item) => item.id === logId);
    if (idx === -1) return;

    const removed = state.logbook[idx];
    if (!confirm(`Vuoi eliminare il volo ${removed.flightCode} (${removed.orig} → ${removed.dest}) dal Logbook?\nOre, XP e saldo verranno ricalcolati.`)) {
      return;
    }

    state.logbook.splice(idx, 1);
    recalculateCareerTotals();
    saveState();
    renderTelemetry();
    renderPerformanceStats();
    renderLogbook();
    showToast(`Volo ${removed.flightCode} rimosso dal Logbook.`, "info");
  }

  // =========================================================================
  // 8. EVENT LISTENERS & UTILITY
  // =========================================================================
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

    // Toggle METAR RAW / Leggibile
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

    document.getElementById("btn-import-simbrief").addEventListener("click", importSimBriefOfp);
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

    // Convertitore LBS <-> KG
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

    document.getElementById("debrief-form").addEventListener("submit", handleDebriefSubmit);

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
    document.getElementById("input-import-json").addEventListener("change", importBackupJson);
  }

  function showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");

    const styles = {
      success: "bg-slate-900 border-emerald-500/50 text-emerald-300",
      error: "bg-slate-900 border-rose-500/50 text-rose-300",
      info: "bg-slate-900 border-cyan-500/50 text-cyan-300"
    };

    toast.className = `pointer-events-auto px-4 py-2.5 rounded-lg border shadow-xl text-xs font-mono transition-opacity duration-300 ${
      styles[type] || styles.info
    }`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), 300);
    }, 3800);
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
})();