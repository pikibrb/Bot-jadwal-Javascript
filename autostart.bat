@echo off
title Discord Bot piki

:loop
echo [INFO] Menjalankan bot...
node app.js

echo [ERROR] Bot mati dengan kode error %errorlevel%
echo [INFO] Restart bot dalam 5 detik...
timeout /t 5 /nobreak >nul
goto loop
