\# ✈️ LIBD Flight Ops \& Career Dispatch — MSFS 2020 EFB



!\[JavaScript](https://img.shields.io/badge/JavaScript-ES6%20Modules-F7DF1E?style=flat-square\&logo=javascript\&logoColor=black)

!\[TailwindCSS](https://img.shields.io/badge/Tailwind\_CSS-UI-38B2AC?style=flat-square\&logo=tailwind-css\&logoColor=white)

!\[MSFS 2020](https://img.shields.io/badge/Simulator-MSFS%202020-0078D4?style=flat-square)

!\[Storage](https://img.shields.io/badge/Storage-LocalStorage%20%2B%20JSON-10B981?style=flat-square)



\*\*Electronic Flight Bag (EFB) operativo, generatore di tratte schedulate e logbook carriera\*\* progettato per \*Microsoft Flight Simulator 2020\*.  

Nato attorno all'hub di \*\*Bari-Karol Wojtyła (LIBD)\*\* ed esteso alle principali rotte europee commerciali, cargo e executive/GA, coordina l'intero flusso pre-volo e post-volo in un'unica interfaccia web senza dipendenze backend.



🔗 \*\*Live Demo:\*\* \[Apri LIBD Flight Ops EFB su GitHub Pages](https://luccheseantonio.github.io/libd-flight-ops-efb/)



\---



\## 📸 Anteprima Interfaccia



> \*Suggerimento: salva due screenshot nella cartella `docs/` con questi nomi per mostrarli automaticamente qui.\*



| Dispatch Operativo \& Meteo Live | Debriefing, Analytics \& Logbook |

| :---: | :---: |

| !\[Dispatch View](docs/preview-dispatch.png) | !\[Logbook View](docs/preview-logbook.png) |



\---



\## 🚀 Funzionalità Principali



\### 1. Motore di Dispatch Multi-Ruolo (`PAX` • `CARGO` • `GA / Executive`)

\* \*\*Operativo Orario Reale (`REAL`) vs Partenza Immediata (`+35m`):\*\* calcola automaticamente il prossimo volo schedulato reale in base all'orario locale corrente (con rollover al giorno successivo `+1g` e pillole interattive per selezionare altre fasce orarie della giornata) oppure genera un ETD immediato arrotondato ai 5 minuti successivi.

\* \*\*Flotta e Scenari Custom:\*\* pesatura intelligente che privilegia gli aeroporti dotati di scenari custom installati (`★`), con filtri per tipologia di volo, destinazione specifica, singolo aeromobile in flotta o selezione manuale della tratta.

\* \*\*Supporto Aviazione Generale \& Business Jet:\*\* gestione dedicata per velivoli a pistoni, turboelica, utility e jet executive (`PA-24 Comanche`, `Cessna 310R`, `Piston/Turbine Duke`, `TBM 850`, `FSR500`, `Kodiak 100`, `Learjet 35A`) con callsign/marche reali e soglie carburante proporzionate.



\### 2. Integrazione SimBrief \& Meteo Live

\* \*\*Pre-compilazione SimBrief 1-Click:\*\* esporta via URL parametrica compagnia, numero volo, callsign, registrazione, aeroporti (`ORIG`/`DEST`/`ALTN`), tipo aeromobile, ETD UTC, durata stimata (`EET`), passeggeri, payload in tonnellate e Cost Index.

\* \*\*Importazione OFP via API:\*\* recupera direttamente dall'API JSON di SimBrief ciclo \*\*AIRAC\*\*, \*\*Block Fuel\*\*, \*\*Riserva\*\*, \*\*Flight Level iniziale\*\*, \*\*piste pianificate\*\* e \*\*rotta ATC completa\*\* (con pulsante di copia rapida negli appunti).

\* \*\*METAR Live + Traduttore in Italiano:\*\* interroga \*AviationWeather.gov\* (con fallback automatico su \*VATSIM\*), evidenzia badge di allerta per vento forte/raffiche/bassa visibilità (`VFR`, `MVFR`, `IFR`, `LIFR`) e permette di commutare istantaneamente tra stringa \*\*RAW\*\* e \*\*bollettino decodificato in italiano\*\*.

\* \*\*Link diretti ChartFox\*\* per origine, destinazione e alternato + checklist pre-volo interattiva (\*SimBrief, Active Sky, BeyondATC, Gees Landing\*).



\### 3. Realismo Operativo (`MEL`) \& Carriera

\* \*\*Modalità Imprevisti MEL:\*\* genera casualmente avarie minori o vincoli operativi (\*APU INOP con Cross-Bleed Start\*, \*Autobrake LOW INOP\*, \*Pack 1 INOP max FL310\*, \*Slot CTOT ristretto\*, o scenari specifici GA come \*DME/ADF INOP\* e \*turbolenza in valle\*) premiando il completamento pulito con XP bonus.

\* \*\*Debriefing \& Convertitore `LBS ↔ KG`:\*\* valuta \*Landing Rate\* (`fpm`), carburante residuo a bordo (con convertitore bidirezionale integrato per aeromobili con indicatori in libbre), puntualità e condotta ATC/SOP, assegnando un voto da \*\*S\*\* a \*\*D\*\*, XP e compenso economico.

\* \*\*Progressione Gradi \& Logbook Persistente:\*\* 6 gradi di carriera (\*Second Officer\* → \*Chief Training Captain\*), statistiche di atterraggio (media fpm, miglior touchdown, percentuale voli S/A, aereo più usato, aeroporti visitati), modifica/eliminazione delle singole voci del logbook ed \*\*esportazione/importazione backup in JSON\*\*.



\---



\## 🏗️ Architettura del Progetto



L'applicazione è strutturata in \*\*Vanilla JavaScript modulare (ES6 Modules)\*\* senza framework o bundler esterni, separando nettamente i dataset operativi dalla logica applicativa:



```text

libd-flight-ops-efb/

├── index.html          # Layout responsive (Tailwind CSS) e pannelli EFB

├── routes.js           # Database aeroporti, flotta commerciale e rotte PAX/CARGO

├── ga\_routes.js        # Estensione flotta GA/Executive, aeroporti alpini/VIP e 32 tratte

├── js/

│   ├── config.js       # Costanti, tabella gradi, scenari MEL/GA-MEL e utility UI

│   ├── state.js        # Persistenza localStorage, ricalcolo carriera e backup JSON

│   ├── schedule.js     # Orologi live UTC/Locale e calcolo finestre orarie reali

│   ├── metar.js        # Fetch METAR (AWC/VATSIM), parser raffiche e decodifica IT

│   ├── simbrief.js     # Builder URL dispatch e parser risposta OFP SimBrief

│   ├── career.js       # Motore valutazione debriefing, logbook e statistiche

│   ├── dispatch.js     # Algoritmo selezione tratte, filtri e rendering scheda volo

│   └── main.js         # Entry point e gestione eventi DOM

└── README.md

```



\---



\## 💻 Avvio in Locale



Poiché il progetto utilizza moduli JavaScript nativi (`<script type="module">`), i browser bloccano il caricamento tramite protocollo `file://` per policy CORS. Per eseguirlo in locale è sufficiente un qualsiasi server HTTP statico:



```bash

\# 1. Clona il repository

git clone \[https://github.com/LuccheseAntonio/libd-flight-ops-efb.git](https://github.com/LuccheseAntonio/libd-flight-ops-efb.git)

cd libd-flight-ops-efb



\# 2. Avvia un server locale (es. con Python)

python -m http.server 8080

```



Apri quindi `http://localhost:8080` nel browser (oppure usa l'estensione \*\*Live Server\*\* su VS Code).



\---



\## 🛠️ Personalizzazione Rotte e Flotta



Per aggiungere nuovi aeroporti, livree o tratte personalizzate:

1\. Modifica `routes.js` (per traffico di linea/cargo) o `ga\_routes.js` (per aviazione generale/business jet).

2\. Imposta `customScenery: true` sugli aeroporti per cui possiedi uno scenario aggiuntivo: il motore di dispatch assegnerà automaticamente peso triplo (`3x`) a quelle destinazioni.



\---



\## 📄 Licenza



Progetto sviluppato a scopo hobbistico e didattico per la simulazione di volo su \*\*Microsoft Flight Simulator 2020\*\*. Tutti i marchi delle compagnie aeree e dei produttori di add-on citati appartengono ai rispettivi proprietari.

