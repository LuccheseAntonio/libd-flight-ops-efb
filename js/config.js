export const STORAGE_KEY = "libd_flight_ops_career_v1";
export const INITIAL_BALANCE = 2500;
export const LBS_TO_KG = 0.45359237;
export const KT_TO_KMH = 1.852;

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
  xp: 0,
  totalMinutes: 0,
  balance: INITIAL_BALANCE,
  logbook: [],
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