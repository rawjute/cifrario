# Cifrario

Gioco a squadre di parole e codici segreti, da giocare nel browser. Un computer fa da server, i giocatori
si collegano da PC, tablet o telefono sulla stessa rete.

## Cosa serve

- **Node.js 18 o più recente** sul computer che fa da server (<https://nodejs.org>). Nessun'altra installazione:
  il gioco non usa pacchetti esterni.

## Avvio

Doppio clic su `avvia.bat`, oppure da un terminale nella cartella del gioco:

```
node server.js
```

La finestra mostra:

- l'indirizzo per i giocatori, ad esempio `http://192.168.1.20:3000`;
- l'indirizzo del pannello master, `http://localhost:3000/master`;
- la **password master**. Se non ne imposti una, ne viene generata una nuova a ogni avvio.
  Per averla fissa, apri `avvia.bat` con il Blocco note, togli `rem ` dalla riga `set MASTER_PASSWORD=…` e scrivi la tua.

La prima volta Windows può chiedere se consentire a Node.js l'accesso alla rete: consenti almeno le **reti private**,
altrimenti i giocatori non riescono a collegarsi.

Per fermare il server chiudi la finestra o premi `Ctrl+C`. Le partite sono tenute in memoria: se fermi il server, si perdono.

## Organizzare una partita

1. Apri il **pannello master**, inserisci la password e premi **+ Nuova partita**.
2. Mostra il codice di 5 caratteri e l'indirizzo che compaiono in alto.
3. I giocatori aprono l'indirizzo, scrivono il codice e il loro nome, scelgono la squadra e, se vogliono,
   le danno un nome (finché la partita non inizia).
4. In **Impostazioni della partita** puoi cambiare i nomi delle squadre, il numero massimo di round e le parole:
   banco predefinito (260 parole), solo le tue parole o entrambi. Se togli la libera scelta, le squadre le formi tu.
5. Quando ci sono tutti premi **Avvia la partita** (servono almeno 2 giocatori per squadra; chi è senza squadra
   viene assegnato in automatico).

In cima a ogni pagina un riquadro dice **cosa fare adesso** (ai giocatori) o **cosa sta succedendo** (al master),
e una barra mostra la fase del round: Indizi › Decifrazione › Risultati.

Il master vede tutto: parole, codici, risposte in preparazione e le chat delle due squadre, dove può anche scrivere.
La casella **Modalità proiezione** nasconde le informazioni segrete, così puoi proiettare il tuo schermo. Il master può
inoltre cambiare il cifratore, sbloccare una risposta confermata per errore, passare al round successivo, terminare
la partita e, dopo lo spareggio, correggere a mano le parole giudicate giuste o sbagliate.

Se un giocatore ricarica la pagina rientra da solo. Se cambia dispositivo, può rientrare scrivendo lo stesso nome
(purché la vecchia pagina sia chiusa).

## Regole

- Ogni squadra riceve **4 parole segrete** numerate da 1 a 4, visibili solo a lei.
- A ogni round un membro di ogni squadra, a turno, è il **cifratore**: riceve un codice di tre cifre diverse
  (ad esempio 3·1·4) e scrive tre indizi, uno per ciascuna di quelle parole, nell'ordine del codice.
- Quando entrambi i cifratori hanno scritto, tutti vedono tutti gli indizi.
  - La squadra ricostruisce il **proprio** codice: sotto ogni numero il pulsante mostra la parola corrispondente.
    Il cifratore guarda senza aiutare. Se la squadra sbaglia, prende un'**incomprensione**.
  - Dal 2° round la squadra prova anche a **intercettare** il codice avversario: nello stesso pannello c'è il
    tabellone degli indizi che gli avversari hanno già usato per ogni numero. Se indovina, prende un'**intercettazione**.
- Dopo ogni round la schermata dei risultati è divisa in due: **la tua squadra** e **la squadra avversaria**.
  Per ciascuna dice, con riquadri verdi e rossi, se ha indovinato il proprio codice e se ha intercettato l'altra,
  quali segnalini ha preso e com'è andato ogni singolo indizio. I segnalini appena guadagnati sono evidenziati con «+1».
- Chi arriva a **2 intercettazioni vince**; chi arriva a **2 incomprensioni perde**.
- Se succede a entrambe le squadre nello stesso round, o si arriva all'ultimo round, vince chi ha il punteggio
  più alto (intercettazioni meno incomprensioni). In caso di parità, **spareggio**: ogni squadra prova a indovinare
  le 4 parole avversarie e vince chi ne indovina di più.

## Giocare fuori dalla rete locale

Il server è pensato per la rete locale. Per far giocare persone collegate da casa serve rendere il computer
raggiungibile da Internet (inoltro della porta sul router o un servizio di tunnel): fallo solo se conosci le
implicazioni di sicurezza della tua rete.

## File

- `server.js`: il server e tutte le regole del gioco.
- `parole.js`: il banco di parole predefinito, modificabile.
- `public/`: le pagine dei giocatori (`index.html`) e del master (`master.html`).
