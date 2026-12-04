@echo off
chcp 65001 >nul
title Pulse Launcher - Creation de l'installateur
cd /d "%~dp0"

echo.
echo  === Pulse Launcher : creation de l'installateur ===
echo.

where npm >nul 2>nul
if errorlevel 1 (
  echo  Node.js n'est pas installe. Installe-le depuis https://nodejs.org puis relance ce fichier.
  pause
  exit /b
)

echo  [1/2] Installation des outils (peut prendre quelques minutes)...
call npm install
if errorlevel 1 goto erreur

echo.
echo  [2/2] Creation de l'installateur...
call npm run build
if errorlevel 1 goto erreur

echo.
echo  C'est pret ! Le dossier "dist" va s'ouvrir.
echo  Double-clique sur "Pulse Launcher Setup ....exe" pour installer.
start "" "%~dp0dist"
pause
exit /b

:erreur
echo.
echo  Oups, il y a eu une erreur. Copie le message ci-dessus et envoie-le a Claude.
echo  Astuce : essaie un clic droit sur ce fichier puis "Executer en tant qu'administrateur".
pause
