import { INITIAL_BALANCE, RANKS, pad2, showToast } from "./config.js";
import {
  state,
  DB,
  saveState,
  recalculateCareerTotals,
  getCurrentRank,
  getTotalDeadheadSpent
} from "./state.js";

export function resetDebriefForm(defaultMinutes = 65) {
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

export function calculateDebriefOutcome() {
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
    10,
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
    else minReserveKg = 80;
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
  const heavyBonus =
    flight.fleetId === "B77L" ||
    flight.fleetId === "B77W" ||
    flight.fleetId === "A359" ||
    flight.fleetId === "A306"
      ? 1.35
      : 1.0;
  const basePay = actualMin * 6.5 * heavyBonus * rankInfo.current.payMultiplier;
  const gradeFactor = grade === "S" ? 1.25 : grade === "A" ? 1.1 : grade === "B" ? 1.0 : 0.75;
  const pay = Math.round(basePay * gradeFactor);

  return { grade, xp, pay, absFpm, fuelRem, actualMin };
}

export function updateDebriefPreview() {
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

export function handleDebriefSubmit(event, onCompleted) {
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

  if (typeof onCompleted === "function") {
    onCompleted();
  }
  saveState();
  renderTelemetry();
  renderPerformanceStats();
  renderLogbook();
}

export function renderTelemetry() {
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

  const dhSpent = getTotalDeadheadSpent();
  const balSubEl = document.getElementById("stat-balance-sub");
  if (balSubEl) {
    balSubEl.textContent = `Compensi netti • Spese TP: € ${dhSpent.toLocaleString("it-IT")}`;
  }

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

  renderDeadheadLog();
}

export function renderPerformanceStats() {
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

export function renderLogbook() {
  const tbody = document.getElementById("logbook-tbody");
  const emptyEl = document.getElementById("logbook-empty");
  const badgeEl = document.getElementById("badge-flights-count");

  const logs = state.logbook || [];
  if (badgeEl) badgeEl.textContent = String(logs.length);

  if (logs.length === 0) {
    tbody.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

  emptyEl.classList.add("hidden");

  tbody.innerHTML = logs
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

export function renderDeadheadLog() {
  const tbody = document.getElementById("deadhead-tbody");
  const emptyEl = document.getElementById("deadhead-empty");
  const badgeEl = document.getElementById("badge-deadhead-count");
  if (!tbody || !emptyEl) return;

  const dhList = state.deadheadHistory || [];
  if (badgeEl) badgeEl.textContent = String(dhList.length);

  // Aggiorna riepilogo contabile
  const totalPay = (state.logbook || []).reduce((sum, e) => sum + (Number(e.payEarned) || 0), 0);
  const dhSpent = getTotalDeadheadSpent();

  const initEl = document.getElementById("ledger-init-bal");
  const revEl = document.getElementById("ledger-flight-rev");
  const costEl = document.getElementById("ledger-dh-cost");
  const netEl = document.getElementById("ledger-net-bal");

  if (initEl) initEl.textContent = `€ ${INITIAL_BALANCE.toLocaleString("it-IT")}`;
  if (revEl) revEl.textContent = `+€ ${totalPay.toLocaleString("it-IT")}`;
  if (costEl) costEl.textContent = `-€ ${dhSpent.toLocaleString("it-IT")}`;
  if (netEl) netEl.textContent = `€ ${state.balance.toLocaleString("it-IT")}`;

  if (dhList.length === 0) {
    tbody.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

  emptyEl.classList.add("hidden");

  tbody.innerHTML = dhList
    .map((item) => {
      const fromCity = DB?.AIRPORTS?.[item.from]?.city || "";
      const toCity = DB?.AIRPORTS?.[item.to]?.city || "";
      const distText = item.distanceNm ? `${item.distanceNm} NM` : "-- NM";

      return `
        <tr class="hover:bg-slate-800/40 transition">
          <td class="py-2.5 px-4 text-slate-400 whitespace-nowrap">${item.dateUtc}</td>
          <td class="py-2.5 px-4 whitespace-nowrap">
            <span class="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
              DEADHEAD / TP
            </span>
          </td>
          <td class="py-2.5 px-4 whitespace-nowrap">
            <span class="font-bold text-slate-200">${item.from}</span>
            ${fromCity ? `<span class="text-[11px] text-slate-500">(${fromCity})</span>` : ""}
            <span class="text-slate-500 mx-1.5">→</span>
            <span class="font-bold text-amber-400">${item.to}</span>
            ${toCity ? `<span class="text-[11px] text-slate-500">(${toCity})</span>` : ""}
          </td>
          <td class="py-2.5 px-4 text-cyan-300 whitespace-nowrap">${distText}</td>
          <td class="py-2.5 px-4 text-right font-semibold text-rose-400 whitespace-nowrap">
            -€ ${Number(item.cost || 0).toLocaleString("it-IT")}
          </td>
          <td class="py-2.5 px-4 text-center whitespace-nowrap">
            <button type="button" data-action="delete-dh" data-id="${item.id}" title="Storna ed elimina voce Deadhead"
              class="px-2 py-1 rounded bg-slate-800 hover:bg-rose-500/20 hover:text-rose-300 border border-slate-700 text-slate-300 transition">
              🗑
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

export function deleteDeadheadEntry(dhId) {
  const idx = (state.deadheadHistory || []).findIndex((item) => item.id === dhId);
  if (idx === -1) return;

  const removed = state.deadheadHistory[idx];
  if (
    !confirm(
      `Vuoi stornare il biglietto Deadhead ${removed.from} → ${removed.to} (-€ ${removed.cost})?\nL'importo verrà riaccreditato sul saldo compagnia.`
    )
  ) {
    return;
  }

  state.deadheadHistory.splice(idx, 1);
  recalculateCareerTotals();
  saveState();
  renderTelemetry();
  showToast(`Trasferimento ${removed.from} → ${removed.to} stornato (+€ ${removed.cost}).`, "info");
}

export function openEditLogModal(logId) {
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

export function closeEditLogModal() {
  document.getElementById("edit-log-modal").classList.add("hidden");
}

export function handleEditLogSubmit(event) {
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

export function deleteLogEntry(logId) {
  const idx = state.logbook.findIndex((item) => item.id === logId);
  if (idx === -1) return;

  const removed = state.logbook[idx];
  if (
    !confirm(
      `Vuoi eliminare il volo ${removed.flightCode} (${removed.orig} → ${removed.dest}) dal Logbook?\nOre, XP e saldo verranno ricalcolati.`
    )
  ) {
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