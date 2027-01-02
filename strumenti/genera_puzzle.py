#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Genera un cruciverba e lo salva in un file JSON indipendente dal motore di gioco.

Uso:
    python3 genera_puzzle.py --output ../puzzle/001-natale.json --seed 42 --titolo "Natale"
    python3 genera_puzzle.py --pool pool/estate.json --titolo "Estate" --output ../puzzle/003-estate.json
    python3 genera_puzzle.py --pool pool/estate.json pool/informatica.json --titolo "Misto"
    python3 genera_puzzle.py --pool pool/alita.json --solo-mai-usate --titolo "Alita"

Le parole di ogni tema stanno in file JSON a parte (cartella pool/, default
pool/natale.json). Il motore (index.html + assets/) carica solo i JSON in
../puzzle/ e non conosce il contenuto: vedi ../README.md per il formato del
pool e lo schema dei dati.

Dopo la generazione, la voce del puzzle (id, file, titolo, sottotitolo,
difficolta) viene aggiunta o aggiornata automaticamente in
../puzzle/indice.json accanto al file scritto: nessuna modifica manuale
all'indice è necessaria.

Strategia:
  - beam search: a ogni livello si mantengono i N migliori stati
  - espansione delle parole più vincolate (euristica MRV), con casualità
    nei gusti per la diversità tra i tentativi
  - vincoli classici: intersezioni solo su lettere uguali, niente parole
    parallele adiacenti, ogni corsa bianca corrisponde a una parola piazzata
  - passesata finale per inserire le parole non piazzate
  - validazione finale: ricava le corse dalla griglia e le confronta
"""

import argparse
import json
import random
import sys
import unicodedata
from datetime import date
from pathlib import Path

# ---------------------------------------------------------------------------
# Pool di parole: un file JSON per tema, nella cartella pool/ (default:
# pool/natale.json). Per un nuovo tema: copia il file, modifica le parole
# e passalo con --pool. Formato documentato nel README.
# ---------------------------------------------------------------------------

LUNGHEZZA_MIN = 3
# Con --solo-mai-usate, sotto questa percentuale di celle bianche la griglia
# è troppo rada (troppi buchi neri): si riprova usando anche le parole
# già usate. È l'unico caso in cui tornano disponibili parole già impiegate.
DENSITA_MINIMA = 45
CARTELLA_POOL = Path(__file__).resolve().parent / "pool"
CARTELLA_PUZZLE = CARTELLA_POOL.parent.parent / "puzzle"
POOL_PREDEFINITO = CARTELLA_POOL / "natale.json"


def errore(messaggio):
    """Stampa un errore su stderr e termina."""
    print(f"Errore: {messaggio}", file=sys.stderr)
    sys.exit(1)


def normalizza_parola(testo):
    """Maiuscolo senza accenti: la griglia ammette solo lettere A-Z."""
    s = unicodedata.normalize("NFD", str(testo).strip().upper())
    return "".join(ch for ch in s if not unicodedata.combining(ch))


def normalizza_list_testo(valore, chiave, percorso):
    """Valore facoltativo 'stringa o lista di stringhe' → lista (vuota se assente)."""
    if valore is None:
        return []
    if isinstance(valore, str):
        valore = [valore]
    if not isinstance(valore, list) or not all(isinstance(x, str) for x in valore):
        errore(f"{percorso}: '{chiave}' deve essere una stringa o una lista di stringhe")
    return valore


def carica_pool(percorso, _stack=()):
    """Legge e valida un file pool di parole.

    Formato atteso (vedi README):
        {"tema": "...", "condivise": ["nome-pool"], "include": ["file.json"],
         "parole": [{"parola": "NOME", "definizione": "..."}]}

    'condivise' (facoltativo) è una stringa o una lista di NOMI di pool in
    strumenti/pool/ (estensione '.json' facoltativa): utile per le parole
    condivise tra più temi. 'include' (facoltativo) è una stringa o una
    lista di PERCORSI verso altri file pool — relativi alla cartella di
    questo file, o assoluti. Le parole dei file indicati fanno parte di
    questo pool, come se stessero nello stesso file (a parità di parola
    prevale la definizione di questo file; i duplicati dei file aggiunti
    sono ignorati con un avviso). Gli include possono essere annidati; un
    include che ricade su se stesso è un errore.

    Sono tollerate anche una lista di voci alla radice e le chiavi
    alternative 'testo'/'indizio'. Restituisce una lista di tuple
    (PAROLA, DEFINIZIONE).
    """
    percorso = Path(percorso)
    try:
        dati = json.loads(percorso.read_text(encoding="utf-8"))
    except FileNotFoundError:
        errore(f"file pool non trovato: {percorso}")
    except json.JSONDecodeError as e:
        errore(f"JSON non valido in {percorso}: {e}")
    include, condivise = [], []
    if isinstance(dati, dict):
        voci = dati.get("parole")
        include = normalizza_list_testo(dati.get("include"), "include", percorso)
        condivise = normalizza_list_testo(dati.get("condivise"), "condivise", percorso)
    elif isinstance(dati, list):
        voci = dati
    else:
        errore(f"{percorso}: atteso un oggetto con la chiave 'parole' o una lista")
    if voci is None:
        # un pool può limitarsi a includere altri file ("parole" assente)
        voci = [] if (include or condivise) else None
    if not isinstance(voci, list) or (not voci and not (include or condivise)):
        errore(f"{percorso}: nessuna parola trovata")

    pool, viste = [], set()
    for i, voce in enumerate(voci, start=1):
        if isinstance(voce, dict):
            parola = voce.get("parola", voce.get("testo", ""))
            definizione = voce.get("definizione", voce.get("indizio", ""))
        else:
            errore(f"{percorso}: voce n. {i} non valida "
                   "(atteso un oggetto con 'parola' e 'definizione')")
        parola = normalizza_parola(parola)
        definizione = str(definizione).strip()
        if not parola:
            errore(f"{percorso}: voce n. {i} senza 'parola'")
        if not parola.isascii() or not all("A" <= ch <= "Z" for ch in parola):
            errore(f"{percorso}: parola '{parola}' non valida — "
                   "servono solo lettere A-Z, senza accenti")
        if not definizione:
            errore(f"{percorso}: parola '{parola}' senza definizione")
        if len(parola) < LUNGHEZZA_MIN:
            print(f"Avviso: '{parola}' più corta di {LUNGHEZZA_MIN} lettere, ignorata")
            continue
        if parola in viste:
            print(f"Avviso: '{parola}' duplicata, ignorata")
            continue
        viste.add(parola)
        pool.append((parola, definizione))

    # Pool condivisi e inclusi: le loro parole si aggiungono a quelle del
    # file corrente, che in caso di duplicato prevale (come in
    # carica_pool_multiple). 'condivise' indica NOMI di pool nella cartella
    # di questo file (estensione '.json' facoltativa); 'include' indica
    # PERCORSI (relativi alla cartella del file, o assoluti).
    aggiunte = [("Condivise", percorso.parent / (n if n.endswith(".json") else n + ".json"))
                for n in condivise]
    aggiunte += [("Include", Path(inc) if Path(inc).is_absolute() else percorso.parent / inc)
                 for inc in include]
    stack = _stack + (percorso.resolve(),)
    for etichetta, percorso_inc in aggiunte:
        if percorso_inc.resolve() in stack:
            errore(f"include ciclico: {percorso_inc} ricade su se stesso")
        nuove = carica_pool(percorso_inc, stack)
        duplicati = 0
        for parola, definizione in nuove:
            if parola in viste:
                duplicati += 1
                print(f"Avviso: '{parola}' già presente nel pool, ignorata")
                continue
            viste.add(parola)
            pool.append((parola, definizione))
        print(f"{etichetta}: {percorso_inc} → +{len(nuove) - duplicati} "
              f"{'parola' if len(nuove) - duplicati == 1 else 'parole'}"
              + (f" ({duplicati} "
                 f"{'duplicato ignorato' if duplicati == 1 else 'duplicati ignorati'})"
                 if duplicati else ""))

    if not pool:
        errore(f"{percorso}: il pool non contiene parole utilizzabili")
    return pool


def carica_pool_multiple(percorsi):
    """Carica e unisce più file pool; i duplicati tra pool diversi vengono
    scartati (vince la prima occorrenza)."""
    pool, viste = [], set()
    for percorso in percorsi:
        for parola, definizione in carica_pool(percorso):
            if parola in viste:
                print(f"Avviso: '{parola}' è già presente in un altro pool, ignorata")
                continue
            viste.add(parola)
            pool.append((parola, definizione))
    if not pool:
        errore("nessuna parola utilizzabile nei pool indicati")
    return pool


def parole_usate_nei_puzzle(nome_pool):
    """Parole già usate nei puzzle con lo stesso tema, estratte dalla soluzione.

    Segue la convenzione sui nomi dei file (vedi parole_usate.py):
    puzzle/NNN-NOME.json usa il pool strumenti/pool/NOME.json, quindi per il
    tema 'alita' si considerano tutti i file puzzle/NNN-alita.json. Le parole
    si ricavano dalle corse della griglia (orizzontali e verticali, 2+
    lettere), come nelle statistiche della pagina statistiche.html.
    """
    usate = set()
    for percorso in sorted(CARTELLA_PUZZLE.glob("*.json")):
        if percorso.stem.split("-", 1)[-1] != nome_pool:
            continue
        try:
            dati = json.loads(percorso.read_text(encoding="utf-8"))
            soluzione = dati["soluzione"]
        except (OSError, json.JSONDecodeError, KeyError, TypeError) as e:
            print(f"Avviso: {percorso.name} ignorato ({e})")
            continue
        griglia = [[None if ch == "." else ch for ch in riga] for riga in soluzione]
        righe, colonne = len(griglia), len(griglia[0])
        for _d, _r, _c, parola in corse(griglia, righe, colonne):
            if len(parola) >= 2:
                usate.add(parola)
    return usate


def nuova_griglia(righe, colonne):
    """Stato: griglia (None = casella nera), usata_h/usata_v (parole Piazzate)."""
    griglia = [[None] * colonne for _ in range(righe)]
    usata_h = [[False] * colonne for _ in range(righe)]
    usata_v = [[False] * colonne for _ in range(righe)]
    return griglia, usata_h, usata_v


def valida_posizione(griglia, usata_h, usata_v, parola, r, c, d, righe, colonne):
    """Controlla se la parola può essere piazzata in (r, c) nella direzione d."""
    dr, dc = (0, 1) if d == "h" else (1, 0)
    pr, pc = (1, 0) if d == "h" else (0, 1)
    n = len(parola)
    usata = usata_h if d == "h" else usata_v
    # la cella prima dell'inizio e dopo la fine deve essere nera
    r0, c0 = r - dr, c - dc
    if 0 <= r0 < righe and 0 <= c0 < colonne and griglia[r0][c0] is not None:
        return False
    r1, c1 = r + dr * n, c + dc * n
    if 0 <= r1 < righe and 0 <= c1 < colonne and griglia[r1][c1] is not None:
        return False
    for i, ch in enumerate(parola):
        rr, cc = r + dr * i, c + dc * i
        if not (0 <= rr < righe and 0 <= cc < colonne):
            return False
        attuale = griglia[rr][cc]
        if attuale is not None:
            if attuale != ch:          # intersezione solo su lettere uguali
                return False
            if usata[rr][cc]:          # non sovrapporre parole parallele
                return False
        else:
            # cella vuota: i vicini perpendicolari devono essere neri
            for s in (-1, 1):
                nr, nc = rr + pr * s, cc + pc * s
                if 0 <= nr < righe and 0 <= nc < colonne and griglia[nr][nc] is not None:
                    return False
    return True


def piazza(griglia, usata_h, usata_v, parola, r, c, d):
    dr, dc = (0, 1) if d == "h" else (1, 0)
    usata = usata_h if d == "h" else usata_v
    for i, ch in enumerate(parola):
        griglia[r + dr * i][c + dc * i] = ch
        usata[r + dr * i][c + dc * i] = True


def trova_posizioni(stato, parola, righe, colonne, solo_intersecate=True):
    """Tutte le posizioni valide per la parola, che intersecano almeno una lettera."""
    griglia, usata_h, usata_v = stato
    posizioni = set()
    for r in range(righe):
        for c in range(colonne):
            lettere = griglia[r][c]
            if lettere is None:
                continue
            for d in ("h", "v"):
                dr, dc = (0, 1) if d == "h" else (1, 0)
                for i, ch in enumerate(parola):
                    if ch != lettere:
                        continue
                    sr, sc = r - dr * i, c - dc * i
                    if not (0 <= sr < righe and 0 <= sc < colonne):
                        continue
                    if solo_intersecate:
                        # deve esserci almeno una cella già occupata
                        occupata = any(
                            griglia[sr + dr * k][sc + dc * k] is not None
                            for k in range(len(parola))
                        )
                        if not occupata:
                            continue
                    if valida_posizione(griglia, usata_h, usata_v, parola, sr, sc, d, righe, colonne):
                        posizioni.add((parola, sr, sc, d))
    return sorted(posizioni)


def tutte_le_posizioni_iniziali(parola, righe, colonne):
    """Posizioni in cui la parola sta nella griglia vuota (prima parola)."""
    n = len(parola)
    candidati = []
    for r in range(righe):
        for c in range(colonne - n + 1):
            candidati.append((parola, r, c, "h"))
    for r in range(righe - n + 1):
        for c in range(colonne):
            candidati.append((parola, r, c, "v"))
    return candidati


def stato_da_piazzamenti(piazzamenti, righe, colonne):
    """Costruisce lo stato (griglia) a partire dalla lista di piazzamenti."""
    griglia, usata_h, usata_v = nuova_griglia(righe, colonne)
    for parola, r, c, d in piazzamenti:
        piazza(griglia, usata_h, usata_v, parola, r, c, d)
    return (griglia, usata_h, usata_v)


def punteggio_di(piazzamenti):
    """Euristica: lettere totali (contando le intersezioni due volte) e numero parole."""
    return (sum(len(p[0]) for p in piazzamenti), len(piazzamenti))


def passesata_finale(rng, pool, stato, piazzamenti, righe, colonne):
    """Riprova a inserire le parole non piazzate, finché possibile."""
    griglia, usata_h, usata_v = stato
    piazzate = {p[0] for p in piazzamenti}
    mancanti = [p for p in pool if p[0] not in piazzate]
    cambiato = True
    while cambiato:
        cambiato = False
        ancora_mancanti = []
        for voce in mancanti:
            posizioni = trova_posizioni(stato, voce[0], righe, colonne)
            if posizioni:
                _, r, c, d = rng.choice(posizioni)
                piazza(griglia, usata_h, usata_v, voce[0], r, c, d)
                piazzamenti.append((voce[0], r, c, d))
                cambiato = True
            else:
                ancora_mancanti.append(voce)
        mancanti = ancora_mancanti
    return stato, piazzamenti


def prova(rng, pool, righe, colonne, ampiezza=12):
    """Beam search: a ogni livello mantiene i `ampiezza` migliori stati.

    Ogni stato espande le parole più "vincolate" (MRV: meno posizioni
    disponibili), provando alcune posizioni a caso per la diversità.
    Restituisce (punteggio, stato, piazzamenti).
    """
    parole = list(pool)
    rng.shuffle(parole)

    # stati iniziali: le parole più lunghe in posizione casuale
    iniziali = sorted(parole, key=lambda p: -len(p[0]))
    beam = []
    for voce in iniziali[:6]:
        candidati = tutte_le_posizioni_iniziali(voce[0], righe, colonne)
        _, r, c, d = rng.choice(candidati)
        p = [(voce[0], r, c, d)]
        beam.append((stato_da_piazzamenti(p, righe, colonne), p,
                     [x for x in parole if x[0] != voce[0]]))

    finiti = []  # stati bloccati (nessuna parola piazzabile)
    while beam:
        nuovi = []
        for stato, piazzamenti, rimaste in beam:
            opzioni = []
            for voce in rimaste:
                posizioni = trova_posizioni(stato, voce[0], righe, colonne)
                if posizioni:
                    opzioni.append((len(posizioni), voce, posizioni))
            if not opzioni:
                finiti.append((stato, piazzamenti, rimaste))
                continue
            min_n = min(o[0] for o in opzioni)
            # espandi fino a 3 parole tra le più vincolate (MRV)
            pari = [o for o in opzioni if o[0] == min_n][:3]
            for _, voce, posizioni in pari:
                if len(posizioni) > 8:
                    posizioni = rng.sample(posizioni, 8)
                for (parola, r, c, d) in posizioni:
                    nuovi_p = piazzamenti + [(parola, r, c, d)]
                    nuovi.append((stato_da_piazzamenti(nuovi_p, righe, colonne),
                                  nuovi_p,
                                  [x for x in rimaste if x[0] != parola]))
        if not nuovi:
            break
        nuovi.sort(key=lambda el: punteggio_di(el[1]), reverse=True)
        seen = set()
        beam = []
        for el in nuovi:
            k = frozenset(el[1])
            if k in seen:
                continue
            seen.add(k)
            beam.append(el)
            if len(beam) >= ampiezza:
                break

    # prendi il migliore tra stati finali e beam, poi passesata finale
    candidati = beam + finiti
    candidati.sort(key=lambda el: punteggio_di(el[1]), reverse=True)
    stato, piazzamenti = candidati[0][0], candidati[0][1]
    stato, piazzamenti = passesata_finale(rng, pool, stato, piazzamenti, righe, colonne)
    return punteggio_di(piazzamenti), stato, piazzamenti


def corse(griglia, righe, colonne):
    """Tutte le corse massime (orizzontali e verticali) di celle bianche."""
    risultato = []
    for d in ("h", "v"):
        for r in range(righe):
            for c in range(colonne):
                if griglia[r][c] is None:
                    continue
                # inizio corsa?
                if d == "h":
                    if c > 0 and griglia[r][c - 1] is not None:
                        continue
                else:
                    if r > 0 and griglia[r - 1][c] is not None:
                        continue
                lettere, rr, cc = [], r, c
                while 0 <= rr < righe and 0 <= cc < colonne and griglia[rr][cc] is not None:
                    lettere.append(griglia[rr][cc])
                    rr += 1 if d == "v" else 0
                    cc += 1 if d == "h" else 0
                risultato.append((d, r, c, "".join(lettere)))
    return risultato


def valida(griglia, piazzamenti, righe, colonne):
    """Verifica che ogni corsa bianca di lunghezza >= 2 sia una parola piazzata
    e che ogni cella bianca appartenga a una parola piazzata."""
    attesi = sorted((d, r, c, w) for (w, r, c, d) in piazzamenti)
    tutte = corse(griglia, righe, colonne)
    # corse singole sono ammesse solo come parte di una parola perpendicolare
    otternuti = sorted(x for x in tutte if len(x[3]) >= 2)
    if attesi != otternuti:
        return False, f"corse attese {attesi} != corse reali {otternuti}"
    coperte = set()
    for parola, r, c, d in piazzamenti:
        dr, dc = (0, 1) if d == "h" else (1, 0)
        for i in range(len(parola)):
            coperte.add((r + dr * i, c + dc * i))
    bianche = {(r, c) for r in range(righe) for c in range(colonne) if griglia[r][c] is not None}
    if bianche != coperte:
        return False, f"celle bianche non coperte: {sorted(bianche - coperte)}"
    return True, "ok"


def numera_e_ordina(piazzamenti, pool, griglia, righe, colonne):
    """Calcola la numerazione classica e restituisce la lista di indizi."""
    definizioni = dict(pool)
    partenze = {}
    for parola, r, c, d in piazzamenti:
        partenze.setdefault((r, c), []).append((parola, d))
    numeri = {}
    numero = 0
    for r in range(righe):
        for c in range(colonne):
            if (r, c) in partenze:
                numero += 1
                numeri[(r, c)] = numero
    indizi = []
    for parola, r, c, d in piazzamenti:
        indizi.append({
            "numero": numeri[(r, c)],
            "direzione": "orizzontale" if d == "h" else "verticale",
            "riga": r,
            "colonna": c,
            "testo": definizioni[parola],
        })
    indizi.sort(key=lambda i: (i["numero"], 0 if i["direzione"] == "orizzontale" else 1))
    return indizi


def costruisci_json(piazzamenti, pool, griglia, righe, colonne, meta):
    indizi = numera_e_ordina(piazzamenti, pool, griglia, righe, colonne)
    neri = [[r, c] for r in range(righe) for c in range(colonne) if griglia[r][c] is None]
    soluzione = ["".join(ch if ch is not None else "." for ch in riga) for riga in griglia]
    return {
        "id": meta["id"],
        "titolo": meta["titolo"],
        "sottotitolo": meta.get("sottotitolo", ""),
        "difficolta": meta.get("difficolta", "Facile"),
        "autore": meta.get("autore", "genera_puzzle.py"),
        "data": meta.get("data", str(date.today())),
        "griglia": {
            "righe": righe,
            "colonne": colonne,
            "caselleNere": neri,
        },
        "soluzione": soluzione,
        "indizi": indizi,
    }


def stampa_griglia(griglia, righe, colonne):
    intestazione = "     " + "".join(f"{c % 10}" for c in range(colonne))
    print(intestazione)
    for r in range(righe):
        riga = "".join(ch or "." for ch in griglia[r])
        print(f"{r:>3}  {riga}")


def aggiorna_indice(percorso_puzzle, meta):
    """Aggiunge la voce del puzzle al manifest indice.json, nella stessa
    cartella del file appena scritto (nessuna modifica manuale necessaria).

    La voce contiene solo i campi che legge il motore: id, file, titolo,
    sottotitolo, difficolta. Rigenerare lo stesso puzzle (stesso id o stesso
    file) aggiorna la voce esistente invece di duplicarla.
    """
    percorso_indice = percorso_puzzle.parent / "indice.json"

    documento = {"puzzle": []}
    if percorso_indice.exists():
        try:
            documento = json.loads(percorso_indice.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError) as e:
            print(f"Avviso: {percorso_indice} illeggibile ({e}), "
                  f"creo un indice nuovo", file=sys.stderr)
    if not isinstance(documento.get("puzzle"), list):
        documento["puzzle"] = []

    voce = {
        "id": meta["id"],
        "file": percorso_puzzle.name,
        "titolo": meta["titolo"],
        "sottotitolo": meta["sottotitolo"],
        "difficolta": meta["difficolta"],
    }
    # sostituisce l'eventuale voce già presente con lo stesso id o lo stesso file
    documento["puzzle"] = [v for v in documento["puzzle"]
                           if isinstance(v, dict)
                           and v.get("id") != voce["id"]
                           and v.get("file") != voce["file"]]
    documento["puzzle"].append(voce)
    documento["puzzle"].sort(key=lambda v: str(v.get("id", "")))

    percorso_indice.write_text(
        json.dumps(documento, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8")
    return percorso_indice


def main():
    ap = argparse.ArgumentParser(description="Genera un cruciverba in JSON")
    ap.add_argument("--output", required=True, help="percorso del file JSON da creare")
    ap.add_argument("--righe", type=int, default=9)
    ap.add_argument("--colonne", type=int, default=9)
    ap.add_argument("--tentativi", type=int, default=1500)
    ap.add_argument("--seed", type=int, default=None, help="seed per riproducibilità")
    ap.add_argument("--id", default=None, help="id del puzzle (default: nome file senza estensione)")
    ap.add_argument("--titolo", default="Nuovo cruciverba")
    ap.add_argument("--sottotitolo", default="")
    ap.add_argument("--difficolta", default="Facile")
    ap.add_argument("--pool", nargs="+", default=None,
                    help="uno o più file JSON con le parole dei temi "
                         f"(default: {POOL_PREDEFINITO})")
    ap.add_argument("--solo-mai-usate", action="store_true",
                    help="con un singolo pool: piazza solo le parole non comparse "
                         "in nessun puzzle con lo stesso tema (puzzle/NNN-tema.json); "
                         "utile per un nuovo puzzle dello stesso tema. Se la griglia "
                         "resta troppo rada (sotto il "
                         f"{DENSITA_MINIMA}%% di celle bianche) riprova ammettendo "
                         "anche le parole già usate; in questo caso, tra tutti i "
                         "tentativi, viene scelto quello con più parole mai usate")
    args = ap.parse_args()

    percorsi_pool = [Path(p) for p in args.pool] if args.pool else [POOL_PREDEFINITO]
    pool = carica_pool_multiple(percorsi_pool)
    print(f"Pool: {', '.join(str(p) for p in percorsi_pool)} — {len(pool)} parole")
    pool_completo = pool  # serve per il fallback di --solo-mai-usate (più sotto)
    if args.solo_mai_usate:
        if len(percorsi_pool) != 1:
            errore("--solo-mai-usate richiede un singolo pool "
                   "(es. --pool pool/alita.json)")
        nome_pool = percorsi_pool[0].stem
        usate = parole_usate_nei_puzzle(nome_pool)
        mai_usate = [voce for voce in pool if voce[0] not in usate]
        if not mai_usate:
            errore(f"il pool '{nome_pool}' è interamente usato: nessuna parola "
                   f"mai comparsa nei puzzle con tema '{nome_pool}'")
        escluse = len(pool) - len(mai_usate)
        print(f"Parole mai usate per il tema '{nome_pool}': {len(mai_usate)}/{len(pool)}"
              + (f" — escluse {escluse} parole già usate" if escluse else ""))
        pool = mai_usate
    limite = max(args.righe, args.colonne)
    troppo_lunghe = [p for p, _ in pool_completo if len(p) > limite]
    if troppo_lunghe:
        print(f"Avviso: parole più lunghe della griglia ({limite}), "
              f"non piazzabili: {', '.join(troppo_lunghe)}")
        pool_completo = [voce for voce in pool_completo if len(voce[0]) <= limite]
        pool = [voce for voce in pool if len(voce[0]) <= limite]
    # In modalità --solo-mai-usate ricordo quali parole mai usate sono
    # piazzabili su questa griglia: servono per la scelta del fallback e per
    # il riepilogo finale.
    mai_usate_piazzabili = ({v[0] for v in mai_usate if len(v[0]) <= limite}
                            if args.solo_mai_usate else set())
    rng = random.Random(args.seed)

    def genera(pool_corrente, chiave=None):
        """Esegue --tentativi prove con il pool indicato e restituisce il migliore.

        Con `chiave` (funzione candidato -> valore confrontabile) la scelta del
        candidato migliore usa quella chiave; altrimenti il punteggio (lettere
        totali, numero parole).
        """
        if chiave is None:
            chiave = lambda c: c[0]
        migliore = None
        for _ in range(max(1, args.tentativi)):
            candidato = prova(rng, pool_corrente, args.righe, args.colonne)
            if migliore is None or chiave(candidato) > chiave(migliore):
                migliore = candidato
        return migliore

    def celle_bianche(di_migliore):
        gr = di_migliore[1][0]
        return sum(1 for riga in gr for ch in riga if ch is not None)

    # Se il pool "mai usate" è vuoto (ad es. tutte le parole rimaste sono più
    # lunghe della griglia), col --solo-mai-usate si passa direttamente al
    # pool completo, invece di crashare.
    if not pool and args.solo_mai_usate and pool_completo:
        print("Nessuna parola mai usata piazzabile in questa griglia: "
              "provo con tutto il pool, anche le parole già usate")
        pool = pool_completo
    if not pool:
        errore("il pool non contiene parole piazzabili in questa griglia")

    migliore = genera(pool)

    # Fallback: con --solo-mai-usate, se le parole mai usate sono poche e la
    # griglia resta troppo rada (troppi buchi neri), si riprova ammettendo
    # anche le parole già usate. È l'unico caso in cui tornano disponibili.
    if args.solo_mai_usate and pool_completo is not pool:
        densita = 100 * celle_bianche(migliore) // (args.righe * args.colonne)
        if densita < DENSITA_MINIMA:
            print(f"Griglia troppo rada ({densita}% di celle bianche, sotto la "
                  f"soglia del {DENSITA_MINIMA}%): riprovo con tutto il pool, "
                  f"anche le parole già usate")
            # Fra i --tentativi prove scelgo la griglia che piazza più parole
            # mai usate (a parità, il punteggio): così le parole rimaste del
            # pool vengono consumate il più possibile.
            candidato = genera(pool_completo, lambda c: (
                sum(1 for p in c[2] if p[0] in mai_usate_piazzabili), c[0]))
            if ((celle_bianche(candidato), len(candidato[2]))
                    > (celle_bianche(migliore), len(migliore[2]))):
                migliore = candidato
                pool = pool_completo
    punteggio, stato, piazzamenti = migliore
    griglia = stato[0]

    ok, messaggio = valida(griglia, piazzamenti, args.righe, args.colonne)
    if not ok:
        print("ERRORE di validazione:", messaggio)
        sys.exit(1)

    meta = {
        "id": args.id or Path(args.output).stem,
        "titolo": args.titolo,
        "sottotitolo": args.sottotitolo,
        "difficolta": args.difficolta,
        "autore": "generato con strumenti/genera_puzzle.py",
        "data": str(date.today()),
    }
    puzzle = costruisci_json(piazzamenti, pool, griglia, args.righe, args.colonne, meta)

    percorso = Path(args.output)
    percorso.parent.mkdir(parents=True, exist_ok=True)
    percorso.write_text(json.dumps(puzzle, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    percorso_indice = aggiorna_indice(percorso, meta)

    tot_caselle = sum(1 for riga in griglia for ch in riga if ch is not None)
    print(f"Griglia {args.righe}x{args.colonne} — parole piazzate: {len(piazzamenti)}/{len(pool)}")
    print(f"Lettere: {tot_caselle} ({100 * tot_caselle // (args.righe * args.colonne)}% "
          f"celle bianche) — punteggio: {punteggio} — seed: {args.seed}")
    if args.solo_mai_usate and mai_usate_piazzabili:
        n_mai = sum(1 for p in piazzamenti if p[0] in mai_usate_piazzabili)
        print(f"Parole mai usate: {n_mai}/{len(mai_usate_piazzabili)}")
    print()
    stampa_griglia(griglia, args.righe, args.colonne)
    print()
    for ind in puzzle["indizi"]:
        d = "O" if ind["direzione"] == "orizzontale" else "V"
        print(f"  {ind['numero']:>2}{d} (r{ind['riga']} c{ind['colonna']}): {ind['testo']}")
    print(f"\nScritto in: {percorso}")
    print(f"Indice aggiornato: {percorso_indice}")


if __name__ == "__main__":
    main()