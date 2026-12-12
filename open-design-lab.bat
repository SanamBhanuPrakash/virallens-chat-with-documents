@echo off
rem ViralLens design lab, round two (ten interaction concepts). Round one is at http://localhost:5177/
cd /d "%~dp0design-lab"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to serve the lab. Or just double-click design-lab\index.html.
  pause
  exit /b 1
)
start "" "http://localhost:5177/v2/"
node serve.mjs
