#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mostra quante parole di ogni pool sono effettivamente usate nei puzzle.

Sfrutta la convenzione sui nomi dei file: puzzle/NNN-NOME.json usa il pool
strumenti/pool/NOME.json (es. 017-alita.json <-> pool/alita.json), quindi
l'associazione puzzle-pool si ricava dal solo nome del file.

Per ogni puzzle legge la soluzione, estrae le parole (corse di 2+ lettere
in orizzontale e verticale) e conta quelle presenti nel pool. Poi mostra un
riepilogo per pool: quante parole distinte sono usate su tutti i puzzle
del tema, e quali pool non hanno ancora nessun puzzle.

Alla fine scrive le statistiche dei pool in strumenti/statistiche.json
(formato deterministico, senza timestamp), letta dalla pagina
statistiche.html del sito: rigenerare i puzzle senza cambiare l'uso delle
parole non produce diff in git.

Uso:
    python3 parole_usate.py
"""
import json
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
POOL_DIR = BASE / "strumenti" / "pool"
PUZZLE_DIR = BASE / "puzzle"
PERCORSO_JSON = BASE / "strumenti" / "statistiche.json"


def parole_pool(percorso, _stack=()):
    """Parole del file pool più quelle dei file indicati in 'condivise'/'include'.

    'condivise' (stringa o lista di NOMI di pool, estensione '.json'
    facoltativa) e 'include' (stringa o lista di PERCORSI, relativi alla
    cartella del file) vengono risolti in modo ricorsivo: le parole
    condivise contano come parte del pool che le include, perché i puzzle
    sono generati dall'unione. Gli errori non sono fatali (è uno strumento
    di statistiche): si avvisa e si continua.
    """
    try:
        dati = json.loads(percorso.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        print(f"Avviso: {percorso.name} ignorato ({e})")
        return set()
    voci = dati if isinstance(dati, list) else dati.get("parole", [])
    parole = {voce["parola"] if isinstance(voce, dict) else voce for voce in voci}
    if isinstance(dati, list):
        aggiunte = []
    else:
        aggiunte = [(n if n.endswith(".json") else n + ".json")
                    for n in _lista_testo(dati.get("condivise"), "condivise", percorso)]
        aggiunte += _lista_testo(dati.get("include"), "include", percorso)
    stack = _stack + (percorso.resolve(),)
    for inc in aggiunte:
        percorso_inc = Path(inc)
        if not percorso_inc.is_absolute():
            percorso_inc = percorso.parent / percorso_inc
        if percorso_inc.resolve() in stack:
            print(f"Avviso: include ciclico in {percorso.name}, ignorato: {inc}")
            continue
        parole |= parole_pool(percorso_inc, stack)
    return parole


def _lista_testo(valore, chiave, percorso):
    """Valore facoltativo 'stringa o lista di stringhe' → lista (vuota se assente)."""
    if valore is None:
        return []
    if isinstance(valore, str):
        valore = [valore]
    if not isinstance(valore, list) or not all(isinstance(x, str) for x in valore):
        print(f"Avviso: {percorso.name}: '{chiave}' non valido (stringa o lista), ignorato")
        return []
    return valore


def carica_pool():
    """Nome del pool (senza estensione) -> insieme delle sue parole.

    Per i pool con 'condivise' o 'include' l'insieme comprende anche le
    parole dei file collegati (il pool efectivo con cui il generatore
    crea i puzzle).
    """
    pools = {}
    for percorso in sorted(POOL_DIR.glob("*.json")):
        pools[percorso.stem] = parole_pool(percorso)
    return pools


def parole_di(soluzione):
    """Parole estratte dalla griglia: corse di 2+ lettere, orizzontali e verticali."""
    righe, colonne = len(soluzione), len(soluzione[0])
    parole = []
    for r in range(righe):
        for c in range(colonne):
            if soluzione[r][c] == ".":
                continue
            # Inizio di una corsa orizzontale (cella precedente nera o bordo)?
            if c == 0 or soluzione[r][c - 1] == ".":
                corsa, cc = [], c
                while cc < colonne and soluzione[r][cc] != ".":
                    corsa.append(soluzione[r][cc])
                    cc += 1
                if len(corsa) >= 2:
                    parole.append("".join(corsa))
            # Inizio di una corsa verticale (cella precedente nera o bordo)?
            if r == 0 or soluzione[r - 1][c] == ".":
                corsa, rr = [], r
                while rr < righe and soluzione[rr][c] != ".":
                    corsa.append(soluzione[rr][c])
                    rr += 1
                if len(corsa) >= 2:
                    parole.append("".join(corsa))
    return parole


def main():
    pools = carica_pool()
    per_pool = {}  # nome pool -> [set parole usate, [numeri dei puzzle]]
    non_trovati = []

    print("Parole usate in ogni puzzle (rispetto al pool di riferimento)")
    for percorso in sorted(PUZZLE_DIR.glob("[0-9]*.json")):
        nome_pool = percorso.stem.split("-", 1)[-1]
        parole_pool = pools.get(nome_pool)
        if parole_pool is None:
            print(f"  {percorso.name}: pool '{nome_pool}' non trovato in strumenti/pool/")
            non_trovati.append(percorso.name)
            continue

        puzzle = json.loads(percorso.read_text(encoding="utf-8"))
        parole = parole_di(puzzle["soluzione"])
        nel_pool = [w for w in parole if w in parole_pool]
        fuori_pool = sorted(set(parole) - parole_pool)

        percentuale = round(100 * len(nel_pool) / len(parole_pool))
        print(f"  {percorso.name}: {len(nel_pool)}/{len(parole_pool)} parole del pool ({percentuale}%)")
        if fuori_pool:
            print(f"      attenzione, parole fuori pool: {', '.join(fuori_pool)}")

        usate, numeri = per_pool.setdefault(nome_pool, [set(), []])
        usate.update(nel_pool)
        # id completo del puzzle (uguale al nome del file senza estensione):
        # serve alla pagina delle statistiche per linkare il cruciverba
        numeri.append(percorso.stem)

    print("\nRiepilogo per pool (parole distinte usate su tutti i puzzle del tema)")
    for nome in sorted(per_pool):
        usate, numeri = per_pool[nome]
        totale = len(pools[nome])
        percentuale = round(100 * len(usate) / totale)
        numeri_brevi = ", ".join(n.split("-")[0] for n in numeri)
        print(f"  {nome}: {len(usate)}/{totale} ({percentuale}%) — puzzle {numeri_brevi}")

    senza_puzzle = sorted(set(pools) - set(per_pool))
    if senza_puzzle:
        print(f"\nPool senza ancora puzzle: {', '.join(senza_puzzle)}")

    if non_trovati:
        print(f"\nFile puzzle senza pool corrispondente: {', '.join(non_trovati)}")

    scrivi_json(per_pool, pools, non_trovati)


def scrivi_json(per_pool, pools, non_trovati):
    """Scrive le statistiche in strumenti/statistiche.json, nel formato
    letto dalla pagina statistiche.html del sito.

    Il riepilogo dei pool senza ancora puzzle resta solo nell'output in
    console (la pagina non lo mostra). Output deterministico (nessun
    timestamp): rigenerare senza modifiche all'uso delle parole non
    produce diff in git.
    """
    documento = {
        "pool": [],
        "senza_pool": non_trovati,
    }
    for nome in sorted(per_pool):
        usate, numeri = per_pool[nome]
        totale = len(pools[nome])
        documento["pool"].append({
            "nome": nome,
            "usate": len(usate),
            "totale": totale,
            "percentuale": round(100 * len(usate) / totale),
            "puzzle": sorted(numeri),
        })
    PERCORSO_JSON.write_text(
        json.dumps(documento, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"\nScritte statistiche in {PERCORSO_JSON}")


if __name__ == "__main__":
    main()