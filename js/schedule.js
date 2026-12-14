import { pad2 } from "./config.js";
import { state, DB } from "./state.js";

export function getAutoFlightType(dateObj = new Date()) {
  const h = dateObj.getHours();
  return h >= 6 && h < 21 ? "PAX" : "CARGO";
}

export function computeRealScheduledTimes(schedTimes, durationMin, forcedSlot = null) {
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

export function computeImmediateTimes(durationMin) {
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

export function findNextDepartingFlightInfo(origIcao) {
  if (!DB || !DB.ROUTES) return null;
  const routes = DB.ROUTES.filter(
    (r) => r.orig === origIcao && Array.isArray(r.schedTimes) && r.schedTimes.length > 0
  );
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

export function updateClocks() {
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
    const nextDeparture = findNextDepartingFlightInfo(state.currentLocation);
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

export function startClocks() {
  updateClocks();
  setInterval(updateClocks, 1000);
}