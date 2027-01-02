# Cruciverba

Cruciverba in italiano, con motore di gioco separato dai dati.

## Struttura

```
cruciverba/
├── index.html              # pagina principale (entry point)
├── statistiche.html        # pagina delle statistiche di copertura dei pool
├── assets/
│   ├── stile.css           # stile
│   ├── motore.js           # motore di gioco (non conosce il contenuto)
│   ├── statistiche.js      # rendering delle statistiche dei pool
│   ├── codice.js           # codec del codice di ripresa portatile (funzioni pure)
│   └── lz-string.min.js    # LZ-String 1.5.0 (MIT), vendorizzato per i codici
├── puzzle/
│   ├── indice.json         # manifest: elenco dei puzzle disponibili
│   ├── 001-natale.json     # dati del puzzle "Natale" (indipendente)
│   ├── 002-estate.json     # dati del puzzle "Estate" (indipendente)
│   ├── 003-misto.json      # dati del puzzle "Misto" (estate+informatica)
│   └── 004-manga.json      # dati del puzzle "Manga" (indipendente)
└── strumenti/
    ├── genera_puzzle.py    # generatore/validatore per nuovi puzzle
    ├── parole_usate.py     # statistiche di copertura dei pool (scrive statistiche.json)
    ├── statistiche.json    # statistiche precalcolate, lette da statistiche.html
    ├── test_codice.js      # test del codec (Deno): deno run --allow-read ...
    └── pool/
        ├── natale.json       # pool di parole del tema natalizio (default)
        ├── estate.json       # pool di parole a tema estivo
        ├── informatica.json  # pool di parole a tema informatica
        └── manga.json        # pool di parole a tema manga/anime
```

Il motore carica `puzzle/indice.json`, sceglie il puzzle (parametro
`?puzzle=id`, altrimenti il primo) e-ne legge il file JSON. I dati sono
totalmente separati dal codice: si può aggiungere un puzzle nuovo senza
toccare `index.html`, `stile.css` o `motore.js`.

## Uso

Servito da Apache (DocumentRoot `/srv/www`):

    http://localhost/cruciverba/

In pagina c'è un selettore per scegliere il cruciverba: alla selezione
l'URL viene aggiornato con `?puzzle=id` (condivisibile e persistente al
refresh).

## Funzioni del motore

- Griglia cliccabile, evidenziazione della parola corrente
- Tastiera fisica (A–Z, frecce, Backspace, Spazio per cambiare direzione)
- Tastiera su schermo attivabile (mobile)
- Elenco indizi orizzontali/verticali cliccabili
- **Verifica**: segnala in rosso le lettere errate
- **Suggerimento**: rivela la cella selezionata
- **Soluzione**: rivela tutto (con conferma)
- **Pulisci**: azzera la griglia
- Progresso e banner di completamento con tempo
- Salvataggio automatico per puzzle (localStorage)

## Statistiche dei pool

La pagina `statistiche.html` (link nel footer della home) mostra, per ogni
pool di definizioni, quante parole distinte sono usate su tutti i puzzle
dello stesso tema. I dati sono precalcolati da `strumenti/parole_usate.py`,
che li scrive in `strumenti/statistiche.json` (output deterministico, senza
timestamp): dopo aver aggiunto o rigenerato un puzzle, rigenerare le
statistiche con

    python3 strumenti/parole_usate.py

Lo script stampa lo stesso riepilogo anche in console, con l'avviso sulle
eventuali parole fuori pool.

## Schema JSON di un puzzle

```json
{
  "id": "001-natale",
  "titolo": "Natale",
  "sottotitolo": "Cruciverba a tema delle feste",
  "difficolta": "Facile",
  "autore": "...",
  "data": "2026-12-26",
  "griglia": {
    "righe": 11,
    "colonne": 11,
    "caselleNere": [[0, 0], [0, 1], ...]
  },
  "soluzione": ["C..EPIFANIA", "..."],
  "indizi": [
    {
      "numero": 1,
      "direzione": "verticale",
      "riga": 0,
      "colonna": 0,
      "testo": "Quella della messa di mezzanotte"
    }
  ]
}
```

Note:

- `soluzione`: una stringa per riga; `.` indica casella nera, le lettere
  sono A–Z maiuscole **senza accenti** (le parole non hanno accenti).
- `indizi`: `numero` è la numerazione classica (assegnata scansionando le
  righe); `riga`/`colonna` sono l'indice 0-based della cella iniziale.
- Le parole si incrociano solo su lettere uguali; ogni corsa bianca di
  lunghezza ≥ 2 corrisponde a esattamente un indizio.

## Creare un nuovo puzzle

1. Prepara il file delle parole del tema in `strumenti/pool/<tema>.json`
   (copia `natale.json` come punto di partenza):

   ```json
   {
     "tema": "Estate",
     "parole": [
       { "parola": "SPIAGGIA", "definizione": "sabbia e mare" },
       { "parola": "GELATO", "definizione": "dolore al freddo d'estate" }
     ]
   }
   ```

   Regole: parole A–Z **senza accenti** (gli accenti vengono rimossi
   automaticamente), almeno 3 lettere, definizione obbligatoria. Duplicati
   e parole troppo corte vengono ignorati con un avviso; il resto è errore.
   La chiave facoltativa `"condivise"` (stringa o lista di **nomi** di pool
   in `strumenti/pool/`, estensione `.json` facoltativa) indica altri pool
   le cui parole vengono considerate come parte di questo, come se stessero
   nello stesso file — utile per le parole condivise tra più temi, ad
   esempio `"condivise": "terra-di-mezzo-condivisi"`. Esiste anche
   `"include"` (stringa o lista di **percorsi**, relativi alla cartella del
   file pool o assoluti), equivalente ma con percorsi espliciti. I pool
   collegati possono essere a loro volta collegati ad altri (un collegamento
   che ricade su se stesso è un errore); a parità di parola prevale la
   definizione del file che li elenca, e i duplicati sono ignorati con un
   avviso. Vale anche per `parole_usate.py`: le statistiche di copertura
   usano il pool effettivo, condiviso compreso.
2. Genera e prova seed diversi finché la griglia è soddisfacente:

   ```bash
   cd strumenti
   python3 genera_puzzle.py --pool pool/estate.json --righe 11 --colonne 11 \
       --output ../puzzle/003-estate.json --seed 123 --tentativi 50 \
       --titolo "Estate" --sottotitolo "Cruciverba delle vacanze" --difficolta "Medio"
   ```

   Senza `--pool` viene usato il default `pool/natale.json`. Con più file
   i pool vengono uniti in un unico elenco (i duplicati tra pool sono
   scartati con un avviso): `--pool pool/estate.json pool/informatica.json`.
   Con `--solo-mai-usate` (che richiede un singolo pool) vengono piazate
   solo le parole **non comparse in nessun puzzle con lo stesso tema**,
   secondo la convenzione sui nomi dei file (`puzzle/NNN-tema.json` ↔
   `pool/tema.json`): utile per creare un nuovo puzzle dello stesso tema
   senza ripetere le parole già usate (le statistiche aggiornate sono in
   `statistiche.html`).
   Se però le parole mai usate sono poche e la griglia resta troppo rada
   (sotto il 45% di celle bianche, troppi buchi neri), il generatore
   riprova automaticamente con tutto il pool, ammettendo anche le parole
   già usate: è l'unico caso in cui queste tornano disponibili. In questo
   caso, fra tutti i `--tentativi` prove viene scelta la griglia che piazza
   **più parole mai usate** (a parità, la migliore in assoluto), così da
   consumare il più possibile le parole rimaste del pool.
   Il seed è riproducibile: stesso seed + stesso pool = stesso puzzle.
   Il plot in console mostra la griglia e la numerazione.
3. Aggiungi la voce in `puzzle/indice.json`:

   ```json
   { "id": "002-estate", "file": "002-estate.json",
     "titolo": "Estate", "sottotitolo": "...", "difficolta": "Medio" }
   ```

Il generatore valida automaticamente: ogni corsa bianca ≥ 2 deve
corrispondere a una parola piazzata e ogni cella bianca deve essere
coperta da almeno una parola.

## Salvare e riprendere la partita su un altro dispositivo

Il pulsante **Salva/Carica** apre una finestra con due uscite:

- **Link di ripresa**: `…?puzzle=id#s=v1.XXXX…` — aprendolo su un altro
  dispositivo si ricarica la partita (se il link riguarda un puzzle
  diverso, si viene reindirizzati a quello giusto).
- **Codice**: solo la parte `v1.XXXX…`, da incollare in un messaggio.

Il codice contiene le lettere inserite, le celle rivelate, il tempo e
l'impronta del puzzle: è compresso (LZ-String) e codificato in base64url,
quindi occupa ~200 caratteri ed è sicuro negli URL. Non c'è nessun
backend: il codice *è* il salvataggio. Sul dispositivo ricevente la
partita viene applicata e salvata anche in `localStorage`, e il codice
viene rimosso dalla barra degli indirizzi.

Il formato è versionato (`v1.`) e l'impronta del puzzle viene
verificata: un codice vecchio o relativo a una versione rigenerata del
puzzle viene rifiutato con un messaggio. Per caricare: incolla codice o
link nel campo "Carica una partita" del modale.

## Requisiti

- Nessun servizio esterno: HTML/CSS/JS vanilla, tutto statico (perfetto
  per GitHub Pages). LZ-String 1.5.0 (MIT) è inclusa in `assets/`.
- Python 3 stdlib (solo per il generatore di puzzle).
- Deno (opzionale, solo per i test del codec):
  `deno run --allow-read strumenti/test_codice.js`.
