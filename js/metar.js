import { KT_TO_KMH } from "./config.js";
import { state } from "./state.js";

let lastMetarCache = { orig: "", dest: "", altn: "", map: {} };

export function renderMetarModeButtons() {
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

export function rerenderCachedMetars() {
  if (!lastMetarCache.orig) return;
  applyMetarRow("orig", lastMetarCache.orig, lastMetarCache.map[lastMetarCache.orig]);
  applyMetarRow("dest", lastMetarCache.dest, lastMetarCache.map[lastMetarCache.dest]);
  applyMetarRow("altn", lastMetarCache.altn, lastMetarCache.map[lastMetarCache.altn]);
}

export async function fetchLiveMetars(orig, dest, altn) {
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
  const idx = Math.round((deg % 360) / 22.5) % 16;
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
        dirRaw === "VRB" ? "direzione variabile" : `${dirRaw}° (${degToCardinalIt(Number(dirRaw))})`;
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
    if (
      /^(?:AUTO|COR|CAVOK|NOSIG|VRB\d+KT|\d{5}(?:G\d+)?KT|\d{3}V\d{3}|\d{4}|R\d{2}.*|(?:FEW|SCT|BKN|OVC|VV)\d{3}.*|SKC|CLR|NCD|NSC|M?\d{2}\/M?\d{2}|[QA]\d{4})$/.test(
        tok
      )
    ) {
      return;
    }
    if (
      /^(?:\+|-|VC)?(?:MI|BC|PR|DR|BL|SH|TS|FZ)?(?:RA|DZ|SN|SG|GR|GS|PL|IC|UP|BR|FG|HZ|FU|SA|DU|VA|SQ|PO|FC|SS|DS)+$/.test(
        tok
      )
    ) {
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