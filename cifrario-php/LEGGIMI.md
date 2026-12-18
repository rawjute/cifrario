# Cifrario (versione PHP)

Gioco a squadre di parole e codici segreti, da giocare nel browser. Questa versione funziona su qualunque
server web con PHP: XAMPP sul tuo computer, il server della scuola o un normale hosting.

## Cosa serve

- **PHP 7.4 o più recente** con l'estensione **mbstring** (c'è quasi sempre, anche in XAMPP).
- Nessun database: le partite vengono salvate come file nella cartella `dati/`.

## Installazione

1. Copia tutta la cartella `cifrario-php` sul server, per esempio in `C:\xampp\htdocs\cifrario`
   (con XAMPP) o nella cartella del sito sul tuo hosting.
2. Apri `config.php` con un editor di testo e sostituisci `cambiami` con una password a tua scelta.
   Finché la password resta `cambiami`, il pannello master non si apre.
3. Verifica che PHP possa scrivere nella cartella `dati/` (in XAMPP è già così; su un hosting, se serve,
   imposta i permessi della cartella a 775 o 777).

Con XAMPP avvia **Apache** dal pannello di controllo. Il gioco sarà a questi indirizzi:

- giocatori: `http://INDIRIZZO-DEL-COMPUTER/cifrario/` (per esempio `http://192.168.1.20/cifrario/`);
- master: `http://localhost/cifrario/master.html`.

Il pannello master mostra in alto l'indirizzo da comunicare ai giocatori. Se Windows chiede se consentire ad Apache
l'accesso alla rete, consenti almeno le **reti private**.

### Sicurezza della cartella `dati/`

Le partite contengono le parole segrete, quindi `dati/` non deve essere leggibile dal browser. Su Apache (XAMPP e
la maggior parte degli hosting) ci pensa il file `dati/.htaccess`. Su altri server (per esempio nginx) blocca
l'accesso a quella cartella nella configurazione del server, oppure in `config.php` sposta `cartella_dati` in una
cartella fuori dal sito.

## Differenze rispetto alla versione Node.js

- Le pagine chiedono lo stato al server circa una volta al secondo, invece di tenere una connessione sempre aperta.
  Le modifiche arrivano quindi con un ritardo massimo di un secondo circa (subito per chi ha fatto l'azione).
- Le partite restano salvate anche se il server si riavvia. Quelle non usate da 24 ore vengono cancellate
  (puoi cambiare il tempo in `config.php`).
- Un giocatore risulta "collegato" se la sua pagina ha contattato il server negli ultimi 7 secondi.

## Organizzare una partita

1. Apri il **pannello master** (`master.html`), inserisci la password e premi **+ Nuova partita**.
2. Mostra il codice di 5 caratteri e l'indirizzo che compaiono in alto.
3. I giocatori aprono l'indirizzo, scrivono il codice e il loro nome, scelgono la squadra e, se vogliono,
   le danno un nome (finché la partita non inizia).
4. In **Impostazioni della partita** puoi cambiare i nomi delle squadre, il numero massimo di round e le parole:
   banco predefinito (260 parole, nel file `parole.php`), solo le tue parole o entrambi.
5. Quando ci sono tutti premi **Avvia la partita** (servono almeno 2 giocatori per squadra; chi è senza squadra
   viene assegnato in automatico).

In cima a ogni pagina un riquadro dice **cosa fare adesso** (ai giocatori) o **cosa sta succedendo** (al master).
Il master vede tutto (parole, codici, risposte in preparazione, chat) e con **Modalità proiezione** può nascondere
le informazioni segrete per proiettare lo schermo. Può anche cambiare il cifratore, sbloccare una risposta confermata
per errore, passare al round successivo, terminare la partita e correggere a mano lo spareggio.

## Regole

- Ogni squadra riceve **4 parole segrete** numerate da 1 a 4, visibili solo a lei.
- A ogni round un membro di ogni squadra, a turno, è il **cifratore**: riceve un codice di tre cifre diverse
  (ad esempio 3·1·4) e scrive tre indizi, uno per ciascuna di quelle parole, nell'ordine del codice.
- Quando entrambi i cifratori hanno scritto, tutti vedono tutti gli indizi.
  - La squadra ricostruisce il **proprio** codice: sotto ogni numero il pulsante mostra la parola corrispondente.
    Il cifratore guarda senza aiutare. Se la squadra sbaglia, prende un'**incomprensione**.
  - Dal 2° round la squadra prova anche a **intercettare** il codice avversario: nello stesso pannello c'è il
    tabellone degli indizi che gli avversari hanno già usato per ogni numero. Se indovina, prende un'**intercettazione**.
- Dopo ogni round la schermata dei risultati è divisa in **la tua squadra** e **la squadra avversaria**, con
  l'esito, i segnalini presi e il dettaglio di ogni indizio.
- Chi arriva a **2 intercettazioni vince**; chi arriva a **2 incomprensioni perde**.
- Se succede a entrambe le squadre nello stesso round, o si arriva all'ultimo round, vince chi ha il punteggio
  più alto (intercettazioni meno incomprensioni). In caso di parità, **spareggio**: ogni squadra prova a indovinare
  le 4 parole avversarie e vince chi ne indovina di più.

## File

- `config.php`: password master e impostazioni.
- `gioco.php`: tutte le regole del gioco e il salvataggio delle partite.
- `api.php`: riceve le richieste delle pagine.
- `parole.php`: il banco di parole predefinito, modificabile.
- `index.html`, `master.html`, `*.js`, `style.css`: le pagine per i giocatori e per il master.
- `dati/`: le partite salvate (si crea e si svuota da sola).
