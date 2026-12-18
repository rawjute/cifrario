<?php
// Impostazioni di Cifrario. Modifica questo file con un editor di testo.
return [
    // Password del pannello master: CAMBIALA prima di usare il gioco.
    // Finché resta "cambiami" il pannello master non si apre.
    // (In alternativa puoi impostarla con la variabile d'ambiente CIFRARIO_PASSWORD.)
    'master_password' => getenv('CIFRARIO_PASSWORD') ?: 'cambiami',

    // Cartella in cui vengono salvate le partite (deve essere scrivibile da PHP).
    'cartella_dati' => __DIR__ . '/dati',

    // Dopo quante ore una partita non più usata viene cancellata.
    'ore_conservazione' => 24,
];
