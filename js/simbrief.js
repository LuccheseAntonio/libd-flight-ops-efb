import { pad2, DEFAULT_CHECKLIST, showToast } from "./config.js";
import { state, DB, saveState } from "./state.js";

export function buildSimBriefUrl(flight) {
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

export async function importSimBriefOfp(onChecklistUpdated) {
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
    if (typeof onChecklistUpdated === "function") {
      onChecklistUpdated(state.activeFlight.checklist);
    }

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

export function renderSimBriefOfpPanel(ofp) {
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