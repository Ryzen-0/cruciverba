/* ==========================================================================
   Test del codice di ripresa portatile (assets/codice.js)
   --------------------------------------------------------------------------
   Eseguire dalla radice del progetto:

       deno run --allow-read strumenti/test_codice.js

   I file sono script "classici" come nel browser: vengono letti, valutati
   con new Function (come farebbe il browser caricandoli con <script>) e il
   codec viene usato senza toccare il DOM.
   ========================================================================== */

const root = new URL("..", import.meta.url);

async function readScript(relPath) {
  return await Deno.readTextFile(new URL(relPath, root));
}

/* LZ-String definisce la globale `LZString` (UMD: nel browser la impostano
   loro, qui la impostiamo noi prima di caricare il codec). */
globalThis.LZString = new Function(
  (await readScript("assets/lz-string.min.js")) + "\nreturn LZString;"
)();

const C = new Function(
  (await readScript("assets/codice.js")) +
    "\nreturn { base64UrlDaBase64, base64DaBase64Url, codificaMaschera," +
    " decodificaMaschera, estraiCodiceDaTesto, codificaStato, decodificaCodice };"
)();

/* -------------------------------------------------------------------------- */

let totali = 0;
let falliti = 0;

function prova(nome, condizione) {
  totali++;
  if (condizione) {
    console.log("  ✓ " + nome);
  } else {
    falliti++;
    console.error("  ✗ " + nome);
  }
}

function stessoContenuto(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/* pseudo-casuale deterministico, per test riproducibili */
let seed = 42;
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}

const LETTERE = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function statoCasuale(numeroCelle, densitaLettere, densitaRivelate) {
  const input = [];
  const rivelate = [];
  for (let i = 0; i < numeroCelle; i++) {
    input.push(rnd() < densitaLettere ? LETTERE[Math.floor(rnd() * 26)] : "");
    rivelate.push(rnd() < densitaRivelate);
  }
  return {
    id: "019-alita",
    fingerprint: "019-alita:-123456789",
    tempo: 754321,
    completato: false,
    input,
    rivelate,
  };
}

console.log("codice.js — test del codice di ripresa\n");

/* 1. Andata-e-ritorno con stato realistico (griglia 15×15, 125 celle bianche) */
const N = 125;
const stato = statoCasuale(N, 0.4, 0.1);
const codice = C.codificaStato(stato);

prova(
  "il codice inizia con il prefisso v1.",
  typeof codice === "string" && codice.startsWith("v1.")
);
prova(
  "il codice contiene solo caratteri sicuri per URL",
  /^v1\.[A-Za-z0-9_-]+$/.test(codice)
);

const dati = C.decodificaCodice(codice);
prova("andata-ritorno: id", !!dati && dati.id === stato.id);
prova("andata-ritorno: impronta griglia", !!dati && dati.fingerprint === stato.fingerprint);
prova("andata-ritorno: tempo", !!dati && dati.tempo === stato.tempo);
prova("andata-ritorno: completato", !!dati && dati.completato === stato.completato);
prova(
  "andata-ritorno: lettere",
  !!dati && dati.input === stato.input.map((c) => c || ".").join("")
);
prova(
  "andata-ritorno: maschera delle rivelate",
  !!dati && stessoContenuto(C.decodificaMaschera(dati.maschera, N), stato.rivelate)
);
console.log(`  (dimensione: ${codice.length} caratteri per ${N} celle)`);

/* 2. Partita completa al 100% (griglia 17×17, tutte rivelate) */
const statoPieno = {
  id: "010-finalfantasy",
  fingerprint: "010-finalfantasy:987654",
  tempo: 0,
  completato: true,
  input: new Array(158).fill("Z"),
  rivelate: new Array(158).fill(true),
};
const dPieno = C.decodificaCodice(C.codificaStato(statoPieno));
prova(
  "partita piena e completata: andata-ritorno",
  !!dPieno &&
    dPieno.completato === true &&
    dPieno.input === "Z".repeat(158) &&
    C.decodificaMaschera(dPieno.maschera, 158).every(Boolean)
);

/* 3. Partita appena iniziata (tutto vuoto) */
const statoVuoto = {
  id: "001-harrypotter",
  fingerprint: "001-harrypotter:1",
  tempo: 0,
  completato: false,
  input: new Array(50).fill(""),
  rivelate: new Array(50).fill(false),
};
const dVuoto = C.decodificaCodice(C.codificaStato(statoVuoto));
prova(
  "partita vuota: andata-ritorno",
  !!dVuoto && dVuoto.input === ".".repeat(50) && dVuoto.completato === false
);

/* 4. Estrazione del codice da link e testo */
const link =
  "https://ryzen-0.github.io/cruciverba/?puzzle=019-alita#s=" + codice;
prova("estrazione da link completo", C.estraiCodiceDaTesto(link) === codice);
{
  const d = C.decodificaCodice(link);
  prova("decodifica da link completo", !!d && d.id === stato.id);
}
prova(
  "estrazione da testo di chat",
  C.estraiCodiceDaTesto("Ehi, riprendi qui: " + codice + " fammi sapere!") === codice
);

/* 5. Input invalidi */
prova("testo senza codice: null", C.decodificaCodice("un testo a caso") === null);
prova("prefisso sbagliato: null", C.decodificaCodice("v2." + codice.slice(3)) === null);
prova(
  "codice corrotto: null",
  C.decodificaCodice(codice.slice(0, Math.floor(codice.length / 2)) + "ABCD") === null
);
prova(
  "valori vuoti: null",
  C.decodificaCodice("") === null &&
    C.decodificaCodice(null) === null &&
    C.decodificaCodice(undefined) === null
);

/* 6. Maschera: lunghezze non multiple di 4 */
for (const n of [1, 3, 4, 5, 12, 13, 125, 158]) {
  const m = Array.from({ length: n }, (_, i) => i % 3 === 0);
  prova(
    `maschera di ${n} celle`,
    stessoContenuto(C.decodificaMaschera(C.codificaMaschera(m), n), m)
  );
}

/* 7. base64url: i caratteri + / = vengono convertiti/rimossi e al ritorno
      il base64 viene reintegrato fino alla lunghezza multipla di 4 */
prova(
  "base64url: caratteri convertiti",
  C.base64UrlDaBase64("ab+cd/ef==") === "ab-cd_ef" &&
    C.base64DaBase64Url("ab-cd_ef") === "ab+cd/ef"
);

console.log(
  falliti === 0
    ? `\nTutti i test passati (${totali}).`
    : `\n${falliti} test falliti su ${totali}.`
);
if (falliti > 0) Deno.exitCode = 1;