/* ==========================================================================
   Cruciverba — motore di gioco
   Non conosce il contenuto dei puzzle: legge solo i file JSON in ../puzzle/
   (manifest: indice.json, poi il file del puzzle scelto via ?puzzle=id).
   Salva i progressi in localStorage e sa codificarli in un codice portatile
   (assets/codice.js) per riprendere la partita su un altro dispositivo.
   ========================================================================== */

"use strict";

const STATO = {
  indice: null,        // manifest dei puzzle
  puzzle: null,        // dati del puzzle corrente
  celle: [],           // celle: { r, c, nera, numero, letteraSoluzione, input, errata }
  parole: [],          // parole: { numero, direzione, riga, colonna, testo, celle:[indici] }
  selezione: null,     // { cella: indice, direzione: "orizzontale"|"verticale" }
  inizio: null,        // timestamp inizio sessione (per il timer)
  completato: false,
};

const CHIAVE_STORAGE = "cruciverba-";

/* True sui dispositivi con puntatore "grossolano" (smartphone, tablet): lì
   il tap su una cella apre la tastiera di sistema (GBoard & co.) tramite un
   input nascosto, invece di mettere a fuoco la cella stessa. */
const DISPOSITIVO_TATILE =
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(pointer: coarse)").matches;

/* --------------------------------------------------------------------------
   Caricamento
   -------------------------------------------------------------------------- */

async function caricaIndice() {
  const risposta = await fetch("puzzle/indice.json");
  if (!risposta.ok) throw new Error("indice.json non trovato");
  return risposta.json();
}

async function caricaPuzzle(id) {
  const voce = STATO.indice.puzzle.find((p) => p.id === id) || STATO.indice.puzzle[0];
  const risposta = await fetch("puzzle/" + voce.file);
  if (!risposta.ok) throw new Error("File puzzle non trovato: " + voce.file);
  const puzzle = await risposta.json();
  // L'id valido è quello dell'indice: è quello che usano URL e selettore
  // (e la chiave dei salvataggi). L'id dentro al file è solo informativo e
  // può anche non corrispondere (es. file rinominato in -v2).
  STATO.idCorrente = voce.id;
  return puzzle;
}

/* --------------------------------------------------------------------------
   Preparazione del puzzle
   -------------------------------------------------------------------------- */

function preparaPuzzle(puzzle) {
  const { righe, colonne, caselleNere } = puzzle.griglia;
  const nere = new Set(caselleNere.map(([r, c]) => r * colonne + c));

  STATO.celle = [];
  for (let r = 0; r < righe; r++) {
    for (let c = 0; c < colonne; c++) {
      const idx = r * colonne + c;
      STATO.celle.push({
        r, c, idx,
        nera: nere.has(idx),
        numero: null,
        letteraSoluzione: puzzle.soluzione[r][c],
        input: "",
        errata: false,
      });
    }
  }

  // parole dagli indizi, con l'elenco delle celle coperte
  STATO.parole = puzzle.indizi.map((ind) => {
    const dr = ind.direzione === "verticale" ? 1 : 0;
    const dc = ind.direzione === "orizzontale" ? 1 : 0;
    const celle = [];
    let r = ind.riga, c = ind.colonna;
    while (r < righe && c < colonne) {
      const idx = r * colonne + c;
      if (STATO.celle[idx].nera) break;
      celle.push(idx);
      r += dr;
      c += dc;
    }
    return { ...ind, celle };
  });

  // numerazione: le celle d'inizio parola prendono il numero dell'indizio
  for (const p of STATO.parole) {
    STATO.celle[p.celle[0]].numero = p.numero;
  }

  STATO.selezione = null;
  STATO.completato = false;
  STATO.inizio = Date.now();
}

/* --------------------------------------------------------------------------
   Persistenza (localStorage, per id di puzzle)
   -------------------------------------------------------------------------- */

function improntaGriglia() {
  // impronta (hash djb2) della soluzione: se il puzzle viene rigenerato
  // la griglia cambia e il progresso salvato non è più compatibile
  const s = STATO.puzzle.soluzione.join("");
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return STATO.idCorrente + ":" + h;
}

function salvaStato() {
  if (!STATO.idCorrente) return;
  const dati = {
    fingerprint: improntaGriglia(),
    input: STATO.celle.filter((c) => !c.nera).map((c) => c.input),
    rivelate: STATO.celle.filter((c) => !c.nera).map((c) => !!c.rivelata),
    tempo: STATO.inizio ? Date.now() - STATO.inizio : 0,
    completato: STATO.completato,
  };
  try {
    localStorage.setItem(CHIAVE_STORAGE + STATO.idCorrente, JSON.stringify(dati));
  } catch (e) { /* storage non disponibile: si continua senza */ }
}

function ripristinaStato() {
  let dati = null;
  try {
    const grezzo = localStorage.getItem(CHIAVE_STORAGE + STATO.idCorrente);
    if (grezzo) dati = JSON.parse(grezzo);
  } catch (e) { dati = null; }
  if (!dati) return;
  if (dati.fingerprint !== improntaGriglia()) {
    azzeraStato(); // puzzle rigenerato: il progresso salvato non è più valido
    return;
  }

  const bianche = STATO.celle.filter((c) => !c.nera);
  bianche.forEach((c, i) => {
    c.input = dati.input && dati.input[i] ? dati.input[i] : "";
    c.rivelata = dati.rivelate && dati.rivelate[i];
  });
  STATO.inizio = Date.now() - (dati.tempo || 0);
  STATO.completato = !!dati.completato;
}

function azzeraStato() {
  try {
    localStorage.removeItem(CHIAVE_STORAGE + STATO.idCorrente);
  } catch (e) { /* ignora */ }
}

/* --------------------------------------------------------------------------
   Codice di ripresa portatile
   --------------------------------------------------------------------------
   La serializzazione vera è in assets/codice.js (funzioni pure). Qui si
   passa lo stato corrente e si applica quello decodificato. */

function generaCodice() {
  const bianche = STATO.celle.filter((c) => !c.nera);
  return codificaStato({
    id: STATO.idCorrente,
    fingerprint: improntaGriglia(),
    tempo: STATO.inizio ? Date.now() - STATO.inizio : 0,
    completato: STATO.completato,
    input: bianche.map((c) => c.input),
    rivelate: bianche.map((c) => !!c.rivelata),
  });
}

function generaLinkDiRipresa() {
  const url = new URL(window.location);
  url.searchParams.set("puzzle", STATO.idCorrente);
  url.hash = "s=" + generaCodice();
  return url.toString();
}

/* Legge il codice dall'hash dell'indirizzo (#s=...). tollera anche il
   percent-encoding, perché alcune app di messaggistica ritoccano i link. */
function leggiCodiceDallHash() {
  const hash = window.location.hash;
  if (!hash.startsWith("#s=")) return null;
  let codice = hash.slice(3);
  if (codice.indexOf("%") >= 0) {
    try {
      codice = decodeURIComponent(codice);
    } catch (e) { /* si usa com'è */ }
  }
  return codice || null;
}

/* Applica i dati decodificati alle celle già preparate. false se la griglia
   non corrisponde (codice di un'altra versione del puzzle). */
function applicaDatiCodice(dati) {
  const bianche = STATO.celle.filter((c) => !c.nera);
  if (dati.input.length !== bianche.length) return false;
  const rivelate = decodificaMaschera(dati.maschera, bianche.length);
  bianche.forEach((c, i) => {
    const ch = dati.input.charAt(i);
    c.input = ch && ch !== "." ? ch : "";
    c.rivelata = rivelate[i];
    c.errata = false;
  });
  STATO.selezione = null;
  STATO.inizio = Date.now() - (dati.tempo || 0);
  STATO.completato = dati.completato;
  return true;
}

/* --------------------------------------------------------------------------
   Rendering
   -------------------------------------------------------------------------- */

function disegnaGriglia() {
  const { righe, colonne } = STATO.puzzle.griglia;
  const contenitore = document.getElementById("griglia");
  contenitore.innerHTML = "";
  contenitore.style.setProperty("--colonne", colonne);
  contenitore.style.gridTemplateColumns = `repeat(${colonne}, var(--cella, 42px))`;

  for (const cella of STATO.celle) {
    const div = document.createElement("div");
    div.className = "casella" + (cella.nera ? " nera" : "");
    div.dataset.idx = cella.idx;
    if (!cella.nera) {
      div.tabIndex = 0;
      div.setAttribute("role", "gridcell");
      if (cella.numero) {
        const num = document.createElement("span");
        num.className = "numero";
        num.textContent = cella.numero;
        div.appendChild(num);
      }
      const lettera = document.createElement("span");
      lettera.className = "lettera";
      div.appendChild(lettera);
      div.addEventListener("click", () => cliccaCella(cella.idx));
    }
    cella.elemento = div;
    contenitore.appendChild(div);
  }
  aggiornaGriglia();
}

function aggiornaGriglia() {
  const parolaCorrente = parolaSelezionata();
  const indiciEvidenza = new Set(parolaCorrente ? parolaCorrente.celle : []);

  for (const cella of STATO.celle) {
    if (cella.nera) continue;
    const el = cella.elemento;
    el.querySelector(".lettera").textContent = cella.input;
    el.classList.toggle("evidenza", indiciEvidenza.has(cella.idx));
    el.classList.toggle("evidenza-forte", STATO.selezione && STATO.selezione.cella === cella.idx);
    el.classList.toggle("errata", cella.errata);
    el.classList.toggle("corretta", !!cella.rivelata);
  }
}

function parolaSelezionata() {
  if (!STATO.selezione) return null;
  const { cella, direzione } = STATO.selezione;
  return STATO.parole.find(
    (p) => p.direzione === direzione && p.celle.includes(cella)
  ) || null;
}

function disegnaIndizi() {
  const olO = document.getElementById("indizi-orizzontali");
  const olV = document.getElementById("indizi-verticali");
  olO.innerHTML = "";
  olV.innerHTML = "";

  for (const p of STATO.parole) {
    const li = document.createElement("li");
    li.dataset.idxParola = STATO.parole.indexOf(p);
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = p.numero;
    li.appendChild(num);
    li.appendChild(document.createTextNode(" " + p.testo));
    li.addEventListener("click", () => selezionaParola(STATO.parole.indexOf(p)));
    (p.direzione === "orizzontale" ? olO : olV).appendChild(li);
  }
  aggiornaIndizi();
}

function aggiornaIndizi() {
  const corrente = STATO.selezione
    ? STATO.parole.findIndex((p) => p === parolaSelezionata())
    : -1;

  document.querySelectorAll("#pannello li").forEach((li) => {
    const idx = Number(li.dataset.idxParola);
    li.classList.toggle("attivo", idx === corrente);
    const p = STATO.parole[idx];
    li.classList.toggle("completato", parolaCompleta(p));
  });

  const ind = document.getElementById("indizio-corrente");
  const p = parolaSelezionata();
  if (p) {
    ind.textContent = `${p.numero} ${p.direzione === "orizzontale" ? "Orizzontale" : "Verticale"}: ${p.testo}`;
  } else {
    ind.textContent = "Seleziona una casella per iniziare";
  }
}

function aggiornaProgresso() {
  const bianche = STATO.celle.filter((c) => !c.nera);
  const riempite = bianche.filter((c) => c.input).length;
  document.getElementById("progresso").textContent =
    `Lettere: ${riempite}/${bianche.length}`;
}

/* --------------------------------------------------------------------------
   Selezione e input
   -------------------------------------------------------------------------- */

function cliccaCella(idx) {
  const cella = STATO.celle[idx];
  if (cella.nera) return;

  const h = STATO.parole.filter((p) => p.direzione === "orizzontale" && p.celle.includes(idx));
  const v = STATO.parole.filter((p) => p.direzione === "verticale" && p.celle.includes(idx));

  if (STATO.selezione && STATO.selezione.cella === idx) {
    // stesso click: cambia direzione se possibile
    const altra = STATO.selezione.direzione === "orizzontale" ? v : h;
    if (altra.length) {
      STATO.selezione.direzione = altra[0].direzione;
    }
  } else {
    const direzione =
      STATO.selezione && STATO.selezione.direzione === "verticale" && v.length
        ? "verticale"
        : h.length ? "orizzontale" : "verticale";
    STATO.selezione = { cella: idx, direzione };
  }

  aggiornaGriglia();
  aggiornaIndizi();
  fuocaCella(idx);
}

function selezionaParola(idxParola) {
  const p = STATO.parole[idxParola];
  if (!p) return;
  // sceglie la prima cella vuota, altrimenti la prima
  const idx = p.celle.find((i) => !STATO.celle[i].input) ?? p.celle[0];
  STATO.selezione = { cella: idx, direzione: p.direzione };
  aggiornaGriglia();
  aggiornaIndizi();
  fuocaCella(idx);
}

function parolaCompleta(p) {
  return p.celle.every((i) => {
    const c = STATO.celle[i];
    return c.input && c.input === c.letteraSoluzione;
  });
}

function scriviLettera(ch) {
  if (!STATO.selezione || STATO.completato) return;
  const cella = STATO.celle[STATO.selezione.cella];
  if (cella.nera) return;

  cella.input = ch.toUpperCase();
  cella.errata = false;
  cella.rivelata = false;

  // avanza nella parola corrente
  const p = parolaSelezionata();
  if (p) {
    const pos = p.celle.indexOf(cella.idx);
    if (pos >= 0 && pos < p.celle.length - 1) {
      STATO.selezione.cella = p.celle[pos + 1];
    }
  }
  dopoModifica();
}

function cancella() {
  if (!STATO.selezione || STATO.completato) return;
  const cella = STATO.celle[STATO.selezione.cella];
  if (cella.input) {
    cella.input = "";
  } else if (pIndietro()) {
    // cancella anche la cella precedente
    const p = parolaSelezionata();
    const pos = p ? p.celle.indexOf(cella.idx) : -1;
    if (pos > 0) {
      const prec = STATO.celle[p.celle[pos - 1]];
      prec.input = "";
      prec.errata = false;
      prec.rivelata = false;
      STATO.selezione.cella = prec.idx;
    }
  }
  dopoModifica();
}

function pIndietro() {
  const p = parolaSelezionata();
  return p && p.celle.indexOf(STATO.selezione.cella) > 0;
}

function muovi(dR, dC) {
  if (!STATO.selezione) return;
  const { righe, colonne } = STATO.puzzle.griglia;
  let r = STATO.celle[STATO.selezione.cella].r + dR;
  let c = STATO.celle[STATO.selezione.cella].c + dC;
  while (r >= 0 && r < righe && c >= 0 && c < colonne) {
    const idx = r * colonne + c;
    if (!STATO.celle[idx].nera) {
      // preferisce la direzione del movimento, ma accetta una parola esistente
      const h = STATO.parole.some((p) => p.direzione === "orizzontale" && p.celle.includes(idx));
      const v = STATO.parole.some((p) => p.direzione === "verticale" && p.celle.includes(idx));
      let direzione = dR !== 0 ? "verticale" : "orizzontale";
      if (direzione === "orizzontale" && !h && v) direzione = "verticale";
      if (direzione === "verticale" && !v && h) direzione = "orizzontale";
      STATO.selezione = { cella: idx, direzione };
      aggiornaGriglia();
      aggiornaIndizi();
      STATO.celle[idx].elemento.focus();
      return;
    }
    r += dR;
    c += dC;
  }
}

function dopoModifica() {
  aggiornaGriglia();
  aggiornaIndizi();
  aggiornaProgresso();
  salvaStato();
  controllaCompletamento();
}

/* --------------------------------------------------------------------------
   Azioni: verifica, suggerimento, soluzione, pulisci
   -------------------------------------------------------------------------- */

function verifica() {
  for (const cella of STATO.celle) {
    if (cella.nera || !cella.input) continue;
    cella.errata = cella.input !== cella.letteraSoluzione;
  }
  dopoModifica();
}

function suggerimento() {
  if (!STATO.selezione) return;
  const cella = STATO.celle[STATO.selezione.cella];
  if (cella.nera) return;
  cella.input = cella.letteraSoluzione;
  cella.rivelata = true;
  cella.errata = false;
  // avanza
  const p = parolaSelezionata();
  if (p) {
    const pos = p.celle.indexOf(cella.idx);
    if (pos >= 0 && pos < p.celle.length - 1) {
      STATO.selezione.cella = p.celle[pos + 1];
    }
  }
  dopoModifica();
}

function soluzione() {
  if (!confirm("Mostrare tutte le soluzioni? Il puzzle verrà considerato completato.")) return;
  for (const cella of STATO.celle) {
    if (cella.nera) continue;
    cella.input = cella.letteraSoluzione;
    cella.rivelata = true;
    cella.errata = false;
  }
  dopoModifica(); // tutti corretti: mostra il banner di completamento
}

function pulisci() {
  if (!confirm("Cancellare tutte le lettere inserite?")) return;
  for (const cella of STATO.celle) {
    if (cella.nera) continue;
    cella.input = "";
    cella.errata = false;
    cella.rivelata = false;
  }
  STATO.completato = false;
  STATO.inizio = Date.now();
  azzeraStato();
  document.getElementById("banner-completato").hidden = true;
  dopoModifica();
}

/* --------------------------------------------------------------------------
   Completamento e timer
   -------------------------------------------------------------------------- */

function formattaTempo(ms) {
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function mostraBannerCompletamento() {
  const banner = document.getElementById("banner-completato");
  document.getElementById("tempo-finale").textContent =
    formattaTempo(Date.now() - STATO.inizio);
  banner.hidden = false;
}

function controllaCompletamento() {
  if (STATO.completato) return;
  const tutte = STATO.celle.every((c) => c.nera || (c.input && c.input === c.letteraSoluzione));
  if (!tutte) return;
  STATO.completato = true;
  salvaStato();
  mostraBannerCompletamento();
}

/* --------------------------------------------------------------------------
   Tastiera fisica e su schermo
   -------------------------------------------------------------------------- */

function gestisciTastiera(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  // Con il modale "Codice" aperto non si scrive nella griglia; Esc lo chiude
  const modale = document.getElementById("modale-codice");
  if (modale && !modale.hidden) {
    if (e.key === "Escape") chiudiModaleCodice();
    return;
  }

  const target = e.target;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

  // normalizza le lettere accentate (le soluzioni non hanno accenti)
  const base = e.key.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/^[a-zA-Z]$/.test(base)) {
    scriviLettera(base.toUpperCase());
    e.preventDefault();
    return;
  }

  switch (e.key) {
    case "Backspace":
      cancella();
      e.preventDefault();
      break;
    case "ArrowUp":
      muovi(-1, 0);
      e.preventDefault();
      break;
    case "ArrowDown":
      muovi(1, 0);
      e.preventDefault();
      break;
    case "ArrowLeft":
      muovi(0, -1);
      e.preventDefault();
      break;
    case "ArrowRight":
      muovi(0, 1);
      e.preventDefault();
      break;
    case " ": {
      // cambia direzione nella cella corrente
      if (STATO.selezione) {
        const idx = STATO.selezione.cella;
        const h = STATO.parole.some((p) => p.direzione === "orizzontale" && p.celle.includes(idx));
        const v = STATO.parole.some((p) => p.direzione === "verticale" && p.celle.includes(idx));
        if (h && v) {
          STATO.selezione.direzione =
            STATO.selezione.direzione === "orizzontale" ? "verticale" : "orizzontale";
          aggiornaGriglia();
          aggiornaIndizi();
        }
      }
      e.preventDefault();
      break;
    }
  }
}

function costruisciTastiera() {
  const contenitore = document.getElementById("tastiera");
  const righe = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];
  for (const lettera of righe) {
    const riga = document.createElement("div");
    riga.className = "riga";
    for (const ch of lettera) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = ch;
      b.addEventListener("click", () => scriviLettera(ch));
      riga.appendChild(b);
    }
    contenitore.appendChild(riga);
  }
  const ultima = document.createElement("div");
  ultima.className = "riga";
  const back = document.createElement("button");
  back.type = "button";
  back.className = "largo";
  back.textContent = "⌫ Indietro";
  back.addEventListener("click", cancella);
  ultima.appendChild(back);
  contenitore.appendChild(ultima);
}

/* --------------------------------------------------------------------------
    Tastiera di sistema (mobile) tramite input nascosto
    -------------------------------------------------------------------------- */

/* Carattere sentinella (spazio a larghezza zero): tiene l'input nascosto
   sempre non vuoto. Android, infatti, non genera l'evento "input" quando
   si preme Backspace su un campo vuoto: senza sentinella la cancellazione
   resterebbe senza effetto. Non essendo una lettera, viene ignorata
   durante l'estrazione del testo. */
const CARATTERE_NASCOSTO = "\u200b";

function costruiscInputNascosto() {
  const inp = document.createElement("input");
  inp.type = "text";
  inp.id = "input-nascosto";
  inp.className = "input-nascosto";
  inp.tabIndex = -1;
  inp.setAttribute("aria-hidden", "true");
  inp.setAttribute("autocomplete", "off");
  inp.setAttribute("autocapitalize", "characters");
  inp.setAttribute("autocorrect", "off");
  inp.setAttribute("spellcheck", "false");
  inp.setAttribute("enterkeyhint", "done");
  inp.value = CARATTERE_NASCOSTO;
  inp.addEventListener("input", gestisciInputNascosto);
  document.body.appendChild(inp);
}

/* La tastiera di sistema si usa sui dispositivi touch, a meno che non sia
   stata attivata la tastiera su schermo del cruciverba. */
function usaTastieraDiSistema() {
  return DISPOSITIVO_TATILE && !document.getElementById("tastieraOn").checked;
}

/* Mette a fuoco la cella: su touch lo fa tramite l'input nascosto, così si
   apre la tastiera di sistema; altrove mette a fuoco direttamente la cella. */
function fuocaCella(idx) {
  if (!usaTastieraDiSistema()) {
    STATO.celle[idx].elemento.focus();
    return;
  }
  const inp = document.getElementById("input-nascosto");
  inp.value = CARATTERE_NASCOSTO;
  inp.focus({ preventScroll: true });
  // con la tastiera aperta la cella potrebbe essere fuori dallo schermo
  STATO.celle[idx].elemento.scrollIntoView({ block: "nearest" });
}

/* Smista quello che la tastiera di sistema scrive nell'input nascosto.
   A ogni evento il campo viene riportato al solo carattere sentinella:
   le lettere finiscono una alla volta nella griglia e la selezione avanza,
   e il Backspace ha sempre qualcosa da cancellare (quindi genera sempre
   l'evento "input", anche a campo "vuoto"). */
function gestisciInputNascosto(e) {
  const inp = e.target;
  const testo = inp.value;
  inp.value = CARATTERE_NASCOSTO;

  // Backspace/Canc della tastiera di sistema
  if (e.inputType && e.inputType.startsWith("delete")) {
    cancella();
    return;
  }
  if (!testo) return;

  // tiene solo le lettere e normalizza gli accenti (come la tastiera fisica)
  const lettere = testo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .match(/[a-zA-Z]/g);
  if (lettere) {
    for (const ch of lettere) scriviLettera(ch);
  }
}

/* --------------------------------------------------------------------------
   Selettore puzzle (sempre visibile, in testa all'header)
   -------------------------------------------------------------------------- */

function costruisciSelettore() {
  const wrapper = document.createElement("label");
  wrapper.className = "selettore-puzzle";
  wrapper.append("Cruciverba: ");
  const selettore = document.createElement("select");
  selettore.className = "badge";
  selettore.setAttribute("aria-label", "Scegli il cruciverba");
  for (const p of STATO.indice.puzzle) {
    const opt = document.createElement("option");
    opt.value = p.id;
    // Formato: "<numero> <argomento> (difficoltà)", es. "001 Harry Potter (Alto)"
    const numero = String(p.id).split("-")[0];
    const argomento = p.titolo.replace(/\s+\d+$/, "");
    opt.textContent = `${numero} ${argomento}` + (p.difficolta ? ` (${p.difficolta})` : "");
    if (p.id === STATO.idCorrente) opt.selected = true;
    selettore.appendChild(opt);
  }
  selettore.addEventListener("change", () => {
    const url = new URL(window.location);
    url.searchParams.set("puzzle", selettore.value);
    window.location.href = url.toString();
  });
  wrapper.appendChild(selettore);
  document.querySelector(".meta").prepend(wrapper);
}

/* --------------------------------------------------------------------------
   Modale "Codice": copia link/codice di ripresa o carica un codice incollato
   -------------------------------------------------------------------------- */

function apriModaleCodice() {
  document.getElementById("codice-link").value = generaLinkDiRipresa();
  document.getElementById("codice-testo").value = generaCodice();
  document.getElementById("codice-incollato").value = "";
  // su touch chiude la tastiera di sistema, se era aperta
  const inp = document.getElementById("input-nascosto");
  if (inp) inp.blur();
  document.getElementById("modale-codice").hidden = false;
  if (!DISPOSITIVO_TATILE) {
    const ta = document.getElementById("codice-link");
    ta.focus();
    ta.select();
  }
}

function chiudiModaleCodice() {
  document.getElementById("modale-codice").hidden = true;
}

/* Copia negli appunti con l'API moderna; se manca (browser vecchi, contesto
   non sicuro) ripiega su una textarea temporanea e execCommand. */
async function copiaNegliAppunti(testo) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(testo);
      return true;
    } catch (e) { /* si ripiega sotto */ }
  }
  const ta = document.createElement("textarea");
  ta.value = testo;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (e) {
    ok = false;
  }
  ta.remove();
  return ok;
}

/* Collega un bottone "Copia" all'area di testo indicata, con feedback. */
function collegaCopia(btnId, areaId) {
  document.getElementById(btnId).addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ok = await copiaNegliAppunti(document.getElementById(areaId).value);
    const etichetta = btn.textContent;
    btn.textContent = ok ? "Copiato ✓" : "Seleziona e copia";
    setTimeout(() => { btn.textContent = etichetta; }, 1800);
    if (!ok) {
      // copia fallita: almeno seleziona il testo per una copia manuale
      const ta = document.getElementById(areaId);
      ta.focus();
      ta.select();
    }
  });
}

/* "Condividi" (mobile): usa la share sheet nativa, se disponibile. */
function preparaCondivisione() {
  const btn = document.getElementById("btn-condividi");
  if (!navigator.share) return; // il bottone resta nascosto
  btn.hidden = false;
  btn.addEventListener("click", async () => {
    try {
      await navigator.share({
        title: "I miei progressi al cruciverba",
        text: "Riprendi il mio cruciverba qui:",
        url: generaLinkDiRipresa(),
      });
    } catch (e) { /* l'utente ha annullato */ }
  });
}

/* Carica la partita da un codice (o link) incollato nel modale. */
function caricaDalCodiceIncollato() {
  const testo = document.getElementById("codice-incollato").value;
  const codice = estraiCodiceDaTesto(testo);
  const dati = decodificaCodice(codice);
  if (!dati) {
    mostraMessaggio("Codice non riconosciuto: controlla di averlo copiato tutto.", true);
    return;
  }
  const voce = STATO.indice.puzzle.find((p) => p.id === dati.id);
  if (!voce) {
    mostraMessaggio("Il cruciverba indicato dal codice non è più nell'elenco.", true);
    return;
  }
  if (voce.id !== STATO.idCorrente) {
    // puzzle diverso: si ricarica la pagina su quello, con il codice nell'hash
    const url = new URL(window.location);
    url.searchParams.set("puzzle", voce.id);
    url.hash = "s=" + codice;
    window.location.href = url.toString();
    return;
  }
  const progressiLocali = STATO.celle.some((c) => !c.nera && c.input);
  if (progressiLocali && !confirm("Caricando il codice la partita presente su questo dispositivo verrà sostituita. Continuare?")) {
    return;
  }
  if (dati.fingerprint !== improntaGriglia() || !applicaDatiCodice(dati)) {
    mostraMessaggio("Codice non compatibile con questa versione del cruciverba (forse è stato rigenerato).", true);
    return;
  }
  salvaStato();
  chiudiModaleCodice();
  disegnaGriglia();
  disegnaIndizi();
  aggiornaProgresso();
  mostraMessaggio("Partita caricata: si può continuare a giocare!");
  if (STATO.completato) mostraBannerCompletamento();
}

/* --------------------------------------------------------------------------
   Toast: messaggi brevi in basso (errori, conferme)
   -------------------------------------------------------------------------- */

let toastTimer = null;

function mostraMessaggio(testo, isError) {
  const el = document.getElementById("toast");
  el.textContent = testo;
  el.classList.toggle("errore", !!isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

/* --------------------------------------------------------------------------
   Avvio
   -------------------------------------------------------------------------- */

async function avvia() {
  let erroreCodice = null;
  let datiDaHash = null;

  try {
    STATO.indice = await caricaIndice();
    const params = new URLSearchParams(window.location.search);

    // Codice di ripresa nell'hash (#s=...): se riguarda un puzzle diverso
    // si redirecta lì mantenendo il codice, altrimenti si applica dopo
    // il caricamento, con priorità sul salvataggio locale.
    const codiceHash = leggiCodiceDallHash();
    if (codiceHash) {
      const dati = decodificaCodice(codiceHash);
      const voce = dati && STATO.indice.puzzle.find((p) => p.id === dati.id);
      if (!dati || !voce) {
        erroreCodice = "Codice di ripresa non riconosciuto.";
      } else {
        const idEffettivo = params.get("puzzle") || STATO.indice.puzzle[0].id;
        if (idEffettivo !== dati.id) {
          const url = new URL(window.location);
          url.searchParams.set("puzzle", dati.id);
          window.location.replace(url.toString()); // mantiene #s=...
          return;
        }
        datiDaHash = dati;
      }
    }

    STATO.puzzle = await caricaPuzzle(params.get("puzzle"));
  } catch (errore) {
    document.getElementById("griglia").textContent =
      "Impossibile caricare il puzzle: " + errore.message;
    return;
  }

  preparaPuzzle(STATO.puzzle);

  if (datiDaHash) {
    if (datiDaHash.fingerprint !== improntaGriglia() || !applicaDatiCodice(datiDaHash)) {
      erroreCodice = "Codice non compatibile con questa versione del cruciverba (forse è stato rigenerato).";
      ripristinaStato();
    } else {
      salvaStato(); // da qui i progressi sono anche in localStorage
      // toglie il codice dalla barra degli indirizzi: al refresh si
      // riprende dal localStorage, come al solito
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  } else {
    ripristinaStato();
  }
  if (erroreCodice) mostraMessaggio(erroreCodice, true);

  document.title = `Cruciverba — ${STATO.puzzle.titolo}`;
  document.getElementById("titolo").textContent = STATO.puzzle.titolo;
  document.getElementById("sottotitolo").textContent = STATO.puzzle.sottotitolo || "";
  document.getElementById("difficolta").textContent = STATO.puzzle.difficolta || "";

  disegnaGriglia();
  disegnaIndizi();
  aggiornaProgresso();
  // banner solo se la partita è stata caricata da un codice importato
  if (datiDaHash && STATO.completato) mostraBannerCompletamento();
  costruisciTastiera();
  costruiscInputNascosto();
  costruisciSelettore();

  document.addEventListener("keydown", gestisciTastiera);

  document.getElementById("btn-verifica").addEventListener("click", verifica);
  document.getElementById("btn-suggerimento").addEventListener("click", suggerimento);
  document.getElementById("btn-soluzione").addEventListener("click", soluzione);
  document.getElementById("btn-pulisci").addEventListener("click", pulisci);
  document.getElementById("btn-stampa").addEventListener("click", () => {
    window.print();
  });
  document.getElementById("btn-chiudi-banner").addEventListener("click", () => {
    document.getElementById("banner-completato").hidden = true;
  });

  document.getElementById("btn-codice").addEventListener("click", apriModaleCodice);
  document.getElementById("btn-chiudi-modale").addEventListener("click", chiudiModaleCodice);
  document.getElementById("modale-codice").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) chiudiModaleCodice(); // click sul fondale
  });
  collegaCopia("btn-copia-link", "codice-link");
  collegaCopia("btn-copia-codice", "codice-testo");
  document.getElementById("btn-carica-codice").addEventListener("click", caricaDalCodiceIncollato);
  preparaCondivisione();

  const toggle = document.getElementById("tastieraOn");
  toggle.addEventListener("change", () => {
    const mostra = toggle.checked;
    document.getElementById("tastiera").hidden = !mostra;
    if (mostra) {
      // attivando la tastiera del cruciverba, chiude la tastiera di sistema
      const inp = document.getElementById("input-nascosto");
      if (inp) inp.blur();
    }
  });
}

avvia();