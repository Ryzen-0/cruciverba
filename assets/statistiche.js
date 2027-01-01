/* ==========================================================================
   Cruciverba — pagina delle statistiche di copertura dei pool
   --------------------------------------------------------------------------
   Renderizza strumenti/statistiche.json, scritto da strumenti/parole_usate.py:
   per ogni pool, quante parole distinte sono usate su tutti i puzzle dello
   stesso tema, con l'elenco dei puzzle che le utilizzano.

   La pagina non fa nessun calcolo: i dati sono precalcolati dallo script
   (unica fonte di verità) e qui vengono solo presentati. Dopo aver aggiunto
   o rigenerato un puzzle, rigenerare le statistiche con:

       python3 strumenti/parole_usate.py
   ========================================================================== */

"use strict";

async function caricaJSON(percorso) {
  const risposta = await fetch(percorso);
  if (!risposta.ok) throw new Error(`${percorso}: HTTP ${risposta.status}`);
  return await risposta.json();
}

function nodo(tag, classi, testo) {
  const el = document.createElement(tag);
  if (classi) el.className = classi;
  if (testo !== undefined) el.textContent = testo;
  return el;
}

/* Una riga del riepilogo: nome del pool, conteggio con barra, elenco dei
   puzzle del tema (ogni numero è un link al cruciverba corrispondente). */
function rigaPool(voce) {
  const riga = nodo("div", "pool-riga");

  const intestazione = nodo("div", "pool-intestazione");
  intestazione.appendChild(nodo("span", "pool-nome", voce.nome));
  intestazione.appendChild(
    nodo(
      "span",
      "pool-conteggio",
      `${voce.usate}/${voce.totale} parole (${voce.percentuale}%)`
    )
  );
  riga.appendChild(intestazione);

  const barra = nodo("div", "pool-barra");
  const riempita = nodo("span", "pool-barra-riempita");
  riempita.style.width = voce.percentuale + "%";
  barra.appendChild(riempita);
  riga.appendChild(barra);

  const puzzle = nodo("div", "pool-puzzle");
  puzzle.appendChild(nodo("span", "pool-puzzle-etichetta", "Puzzle: "));
  (voce.puzzle || []).forEach((id, i) => {
    if (i > 0) puzzle.appendChild(nodo("span", "pool-separatore", " · "));
    const link = nodo("a", null, id.split("-")[0]);
    link.href = "index.html?puzzle=" + encodeURIComponent(id);
    puzzle.appendChild(link);
  });
  riga.appendChild(puzzle);

  return riga;
}

async function avvia() {
  const contenitore = document.getElementById("statistiche");
  try {
    const dati = await caricaJSON("strumenti/statistiche.json");

    contenitore.textContent = "";
    for (const voce of dati.pool || []) contenitore.appendChild(rigaPool(voce));

    /* Gli avvisi dello script, riportati in pagina */
    const senzaPuzzle = dati.senza_puzzle || [];
    if (senzaPuzzle.length > 0) {
      contenitore.appendChild(
        nodo(
          "p",
          "avviso-pool",
          "Pool senza ancora puzzle: " + senzaPuzzle.join(", ")
        )
      );
    }
    const senzaPool = dati.senza_pool || [];
    if (senzaPool.length > 0) {
      contenitore.appendChild(
        nodo(
          "p",
          "avviso-pool",
          "File puzzle senza pool corrispondente: " + senzaPool.join(", ")
        )
      );
    }
    contenitore.setAttribute("aria-busy", "false");
  } catch (e) {
    contenitore.setAttribute("aria-busy", "false");
    contenitore.textContent = "";
    contenitore.appendChild(
      nodo(
        "p",
        "errore",
        "Impossibile caricare le statistiche: " +
          (e && e.message ? e.message : e)
      )
    );
  }
}

if (typeof document !== "undefined") avvia();