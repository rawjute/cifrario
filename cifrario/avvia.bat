@echo off
rem Avvio di Cifrario su questo computer.
rem Per una password master fissa togli "rem " dalla riga sotto e scrivi la tua password.
set MASTER_PASSWORD=decrypto
set PORT=3000
cd /d "%~dp0"
node server.js
pause
