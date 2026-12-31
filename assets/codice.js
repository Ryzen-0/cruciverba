/* ==========================================================================
   Cruciverba — codice di ripresa portatile
   --------------------------------------------------------------------------
   Funzioni pure (niente DOM, niente stato di gioco) che serializzano la
   partita in un codice compatto e sicuro per URL, per continuare a giocare
   su un altro dispositivo senza backend (GitHub Pages serve solo file
   statici).

   Formato del codice:   v1.<base64url(payload compresso con LZ)>
   Payload:              <id puzzle>|<impronta griglia>|<tempo ms>|
                         <completato>|<lettere>|<maschera rivelate>

   - lettere: un carattere per ogni cella bianca (nell'ordine in cui le
     crea preparaPuzzle), "." se vuota;
   - maschera rivelate: un bit per cella bianca (cella rivelata coi
     suggerimenti), impacchettato in esadecimale;
   - impronta: la stessa usata dal salvataggio in localStorage
     (improntaGriglia), per rifiutare i codici non più compatibili se il
     puzzle viene rigenerato.

   La compressione usa LZ-String (MIT), vendored in assets/lz-string.min.js;
   il risultato è poi convertito in base64url: il codice contiene solo
   caratteri [A-Za-z0-9_-] e va bene sia nell'hash dell'URL (#s=...) sia
   incollato a mano in un messaggio.
   ========================================================================== */

"use strict";

const CODICE_PREFIX = "v1.";

/* --- base64url (RFC 4648): senza + / =, sicuro negli URL --- */

function base64UrlDaBase64(b64) {
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64DaBase64Url(b64url) {
  let b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  return b64;
}

/* --- maschera delle celle rivelate: bit -> esadecimale e inverso --- */

function codificaMaschera(rivelate) {
  let hex = "";
  for (let i = 0; i < rivelate.length; i += 4) {
    let nibble = 0;
    for (let j = 0; j < 4; j++) {
      nibble = (nibble << 1) | (rivelate[i + j] ? 1 : 0);
    }
    hex += nibble.toString(16);
  }
  return hex;
}

function decodificaMaschera(hex, numeroCelle) {
  const out = new Array(numeroCelle).fill(false);
  for (let i = 0; i < numeroCelle; i++) {
    const ch = hex.charAt(Math.floor(i / 4));
    if (!ch) break; // maschera più corta del previsto: le celle in più non rivelate
    out[i] = Boolean((parseInt(ch, 16) >> (3 - (i % 4))) & 1);
  }
  return out;
}

/* --- estrae il codice-normalizzato da un testo qualsiasi ---
   Va bene il codice puro, il link di ripresa completo, oppure un messaggio
   di chat che lo contiene. Restituisce il codice o null. */

function estraiCodiceDaTesto(testo) {
  const s = String(testo == null ? "" : testo);
  const re = new RegExp(CODICE_PREFIX.replace(/\./g, "\\.") + "[A-Za-z0-9_\\-]+");
  const m = s.match(re);
  return m ? m[0] : null;
}

/* --- codifica ---
   stato: { id, fingerprint, tempo (ms), completato (bool),
            input: array di lettere ("" se vuota),
            rivelate: array di bool }
   Restituisce il codice stringa, o null in caso di errore. */

function codificaStato(stato) {
  const input = stato.input.map((ch) => (ch ? ch : ".")).join("");
  const payload = [
    stato.id,
    stato.fingerprint,
    String(Math.max(0, Math.floor(stato.tempo || 0))),
    stato.completato ? "1" : "0",
    input,
    codificaMaschera(stato.rivelate || []),
  ].join("|");
  const compresso = LZString.compressToBase64(payload);
  if (!compresso) return null;
  return CODICE_PREFIX + base64UrlDaBase64(compresso);
}

/* --- decodifica ---
   Accetta il codice, un link di ripresa o un testo che lo contiene.
   Restituisce { id, fingerprint, tempo, completato, input, maschera }
   oppure null se il codice è invalido o di formato non riconosciuto. */

function decodificaCodice(testo) {
  const codice = estraiCodiceDaTesto(testo);
  if (!codice) return null;
  try {
    const payload = LZString.decompressFromBase64(
      base64DaBase64Url(codice.slice(CODICE_PREFIX.length))
    );
    if (!payload) return null;
    const parti = payload.split("|");
    if (parti.length !== 6) return null;
    const [id, fingerprint, tempo, completato, input, maschera] = parti;
    if (!id || !fingerprint) return null;
    return {
      id,
      fingerprint,
      tempo: parseInt(tempo, 10) || 0,
      completato: completato === "1",
      input,
      maschera,
    };
  } catch (e) {
    return null;
  }
}

/* Export per test in Node (nel browser viene ignorato) */
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CODICE_PREFIX,
    base64UrlDaBase64,
    base64DaBase64Url,
    codificaMaschera,
    decodificaMaschera,
    estraiCodiceDaTesto,
    codificaStato,
    decodificaCodice,
  };
}