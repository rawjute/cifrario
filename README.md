# Cifrario

Gioco a squadre di parole e codici segreti, da giocare nel browser. Due squadre ricevono quattro parole segrete
ciascuna; a ogni round un giocatore, il cifratore, dà tre indizi per far indovinare un codice alla propria squadra,
mentre gli avversari provano a intercettarlo. Un master (per esempio un insegnante o l'organizzatore della serata)
crea la partita, la avvia e la segue in tempo reale.

- Si entra con un **codice partita** di 5 caratteri, da PC, tablet o telefono.
- Il **master** vede tutto, può gestire squadre e giocatori e ha una modalità proiezione che nasconde le informazioni segrete.
- Banco di **260 parole** predefinite, oppure parole scelte dal master (per esempio il lessico di una materia).
- Interfaccia in italiano, con un riquadro che dice a ogni giocatore cosa fare e risultati di ogni round spiegati passo per passo.

## Due versioni, stesse regole

| | Cartella | Cosa serve | Quando sceglierla |
|---|---|---|---|
| **Node.js** | [`cifrario/`](cifrario/) | Node.js 18+, nessun pacchetto da installare | Per avviarlo al volo sul proprio computer: `node server.js` |
| **PHP** | [`cifrario-php/`](cifrario-php/) | PHP 7.4+ con mbstring, nessun database | Per XAMPP, il server della scuola o un normale hosting |

Le istruzioni di installazione e le regole complete sono nel `LEGGIMI.md` di ciascuna cartella.

## Avvio rapido

**Node.js**

```
cd cifrario
node server.js
```

La finestra mostra l'indirizzo per i giocatori e la password master (impostabile con la variabile `MASTER_PASSWORD`).

**PHP (XAMPP)**

1. Copia `cifrario-php` in `C:\xampp\htdocs\cifrario`.
2. In `config.php` sostituisci `cambiami` con la tua password.
3. Avvia Apache e apri `http://localhost/cifrario/master.html`.
