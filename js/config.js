export const STORAGE_KEY = "libd_flight_ops_career_v1";
export const INITIAL_BALANCE = 2500;
export const LBS_TO_KG = 0.45359237;
export const KT_TO_KMH = 1.852;

// Tariffa Teletrasporto / Biglietto Deadhead
export const DEADHEAD_BASE_FEE = 60;   // € quota fissa gestione
export const DEADHEAD_PER_NM = 0.35;   // € per miglio nautico ortodromico
export const DEADHEAD_MIN_COST = 85;   // € minimo per spostamento

export const AIRPORT_COORDS = {
  // Italia
  LIBD: { lat: 41.1389, lon: 16.7606 },
  LIRF: { lat: 41.8003, lon: 12.2389 },
  LIMC: { lat: 45.6306, lon: 8.7281 },
  LIML: { lat: 45.4451, lon: 9.2767 },
  LIME: { lat: 45.6739, lon: 9.7042 },
  LIMF: { lat: 45.2008, lon: 7.6496 },
  LIPZ: { lat: 45.5053, lon: 12.3519 },
  LIPQ: { lat: 45.8275, lon: 13.4722 },
  LIPE: { lat: 44.5354, lon: 11.2887 },
  LIRQ: { lat: 43.8100, lon: 11.2051 },
  LIRP: { lat: 43.6839, lon: 10.3927 },
  LICJ: { lat: 38.1760, lon: 13.0910 },
  LICC: { lat: 37.4668, lon: 15.0664 },
  // Germania
  EDDP: { lat: 51.4239, lon: 12.2364 },
  EDDF: { lat: 50.0379, lon: 8.5622 },
  EDDK: { lat: 50.8659, lon: 7.1427 },
  EDDM: { lat: 48.3538, lon: 11.7861 },
  EDDB: { lat: 52.3667, lon: 13.5033 },
  // UK & Irlanda
  EGSS: { lat: 51.8850, lon: 0.2350 },
  EGLL: { lat: 51.4700, lon: -0.4543 },
  EGKK: { lat: 51.1537, lon: -0.1821 },
  EGGW: { lat: 51.8747, lon: -0.3683 },
  EIDW: { lat: 53.4213, lon: -6.2701 },
  // Benelux & Francia
  EHAM: { lat: 52.3086, lon: 4.7639 },
  EBBR: { lat: 50.9014, lon: 4.4844 },
  LFPG: { lat: 49.0097, lon: 2.5479 },
  LFPO: { lat: 48.7233, lon: 2.3794 },
  LFOB: { lat: 49.4544, lon: 2.1128 },
  LFMD: { lat: 43.5420, lon: 6.9535 },
  // Spagna
  LEBL: { lat: 41.2971, lon: 2.0785 },
  LEMD: { lat: 40.4719, lon: -3.5626 },
  LEPA: { lat: 39.5517, lon: 2.7388 },
  // Svizzera & Austria
  LSZH: { lat: 47.4647, lon: 8.5492 },
  LSZA: { lat: 46.0043, lon: 8.9106 },
  LSZS: { lat: 46.5341, lon: 9.8841 },
  LOWW: { lat: 48.1103, lon: 16.5697 },
  LOWI: { lat: 47.2602, lon: 11.3440 },
  // Europa Centrale & Orientale
  LKPR: { lat: 50.1008, lon: 14.2600 },
  LHBP: { lat: 47.4369, lon: 19.2556 },
  LBSF: { lat: 42.6952, lon: 23.4062 },
  LGAV: { lat: 37.9364, lon: 23.9445 },
  EPWA: { lat: 52.1657, lon: 20.9671 },
  LROP: { lat: 44.5711, lon: 26.0850 }
};

export function calculateDistanceNm(origIcao, destIcao) {
  if (!origIcao || !destIcao || origIcao === destIcao) return 0;
  const c1 = AIRPORT_COORDS[origIcao];
  const c2 = AIRPORT_COORDS[destIcao];
  if (!c1 || !c2) return 350; // fallback prudenziale

  const toRad = (deg) => (deg * Math.PI) / 180;
  const R_NM = 3440.065;
  const dLat = toRad(c2.lat - c1.lat);
  const dLon = toRad(c2.lon - c1.lon);
  const lat1 = toRad(c1.lat);
  const lat2 = toRad(c2.lat);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R_NM * c);
}

export function calculateInitialBearing(origIcao, destIcao) {
  const c1 = AIRPORT_COORDS[origIcao];
  const c2 = AIRPORT_COORDS[destIcao];
  if (!c1 || !c2 || origIcao === destIcao) return 0;

  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const lat1 = toRad(c1.lat);
  const lat2 = toRad(c2.lat);
  const dLon = toRad(c2.lon - c1.lon);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const brng = Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
  return brng === 0 ? 360 : brng;
}

export function calculateDeadheadCost(origIcao, destIcao) {
  const distanceNm = calculateDistanceNm(origIcao, destIcao);
  if (distanceNm <= 0) return { distanceNm: 0, cost: 0 };

  const rawCost = DEADHEAD_BASE_FEE + distanceNm * DEADHEAD_PER_NM;
  const roundedCost = Math.max(DEADHEAD_MIN_COST, Math.round(rawCost / 5) * 5);
  return { distanceNm, cost: roundedCost };
}

export const RANKS = [
  { title: "Second Officer", minXp: 0, payMultiplier: 1.0 },
  { title: "First Officer", minXp: 1000, payMultiplier: 1.15 },
  { title: "Senior First Officer", minXp: 2500, payMultiplier: 1.3 },
  { title: "Captain", minXp: 5000, payMultiplier: 1.5 },
  { title: "Senior Line Captain", minXp: 9000, payMultiplier: 1.75 },
  { title: "Chief Training Captain", minXp: 15000, payMultiplier: 2.0 }
];

export const MEL_SCENARIOS = [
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

export const GA_MEL_SCENARIOS = [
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

export const DEFAULT_CHECKLIST = {
  simbrief: false,
  activesky: false,
  beyondatc: false,
  gees: false
};

export const DEFAULT_STATE = {
  currentLocation: "LIBD",
  simbriefUser: "",
  melEnabled: false,
  metarDecoded: false,
  scheduleMode: "REAL", // "REAL" | "NOW"
  mapMode: "ACTIVE",    // "ACTIVE" | "NETWORK" | "LOGBOOK"
  xp: 0,
  totalMinutes: 0,
  balance: INITIAL_BALANCE,
  logbook: [],
  deadheadHistory: [],
  activeFlight: null
};

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;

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